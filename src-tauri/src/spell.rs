use serde::Serialize;

#[derive(Serialize, Clone, Debug, PartialEq)]
pub struct Miss {
    pub word: String,
    pub suggestions: Vec<String>,
    pub repeated: bool,
}

pub fn check(lang: &str, texts: &[String]) -> Result<Vec<Vec<Miss>>, String> {
    imp::check(lang, texts)
}

#[cfg(not(windows))]
mod imp {
    pub fn check(_lang: &str, _texts: &[String]) -> Result<Vec<Vec<super::Miss>>, String> {
        Err("Spell check uses the Windows spell checker and works only on Windows.".into())
    }
}

#[cfg(windows)]
mod imp {
    use super::Miss;
    use std::collections::HashMap;
    use windows::core::{HSTRING, PWSTR};
    use windows::Win32::Foundation::S_OK;
    use windows::Win32::Globalization::{ISpellChecker, ISpellCheckerFactory, SpellCheckerFactory, CORRECTIVE_ACTION_DELETE};
    use windows::Win32::System::Com::{CoCreateInstance, CoInitializeEx, CoTaskMemFree, IEnumString, CLSCTX_INPROC_SERVER, COINIT_MULTITHREADED};

    fn strings(e: &IEnumString, max: usize) -> Vec<String> {
        let mut out = Vec::new();
        while out.len() < max {
            let mut buf = [PWSTR::null()];
            let mut n = 0u32;
            if unsafe { e.Next(&mut buf, Some(&mut n)) } != S_OK || n == 0 || buf[0].is_null() {
                break;
            }
            if let Ok(s) = unsafe { buf[0].to_string() } {
                out.push(s);
            }
            unsafe { CoTaskMemFree(Some(buf[0].0 as *const _)) };
        }
        out
    }

    fn supported(f: &ISpellCheckerFactory, tag: &str) -> bool {
        unsafe { f.IsSupported(&HSTRING::from(tag)) }.is_ok_and(|b| b.as_bool())
    }

    fn language(f: &ISpellCheckerFactory, lang: &str) -> Option<String> {
        let base = lang.split('-').next().unwrap_or(lang).to_lowercase();
        let preferred = [lang.to_string(), if base == "en" { "en-US".into() } else { format!("{base}-{}", base.to_uppercase()) }];
        if let Some(t) = preferred.iter().find(|t| supported(f, t)) {
            return Some(t.clone());
        }
        let all = strings(&unsafe { f.SupportedLanguages() }.ok()?, 500);
        all.into_iter().find(|t| t.split('-').next().is_some_and(|b| b.eq_ignore_ascii_case(&base)))
    }

    pub fn check(lang: &str, texts: &[String]) -> Result<Vec<Vec<Miss>>, String> {
        let _ = unsafe { CoInitializeEx(None, COINIT_MULTITHREADED) };
        let f: ISpellCheckerFactory = unsafe { CoCreateInstance(&SpellCheckerFactory, None, CLSCTX_INPROC_SERVER) }.map_err(|e| format!("Couldn't start the Windows spell checker. ({e})"))?;
        let tag = language(&f, lang).ok_or("Windows has no spell checker for this language. Add the language in Windows Settings (Time & language → Language & region), then try again.")?;
        let sc = unsafe { f.CreateSpellChecker(&HSTRING::from(tag.as_str())) }.map_err(|e| format!("Couldn't start the Windows spell checker. ({e})"))?;
        let mut suggestions = HashMap::new();
        texts.iter().map(|t| misses(&sc, t, &mut suggestions)).collect()
    }

    fn misses(sc: &ISpellChecker, text: &str, cache: &mut HashMap<String, Vec<String>>) -> Result<Vec<Miss>, String> {
        let wide: Vec<u16> = text.encode_utf16().collect();
        let errs = unsafe { sc.Check(&HSTRING::from(text)) }.map_err(|e| format!("Spell check failed. ({e})"))?;
        let mut out: Vec<Miss> = Vec::new();
        loop {
            let mut e = None;
            if unsafe { errs.Next(&mut e) } != S_OK {
                break;
            }
            let Some(e) = e else { break };
            let start = unsafe { e.StartIndex() }.unwrap_or(0) as usize;
            let len = unsafe { e.Length() }.unwrap_or(0) as usize;
            let Some(w) = wide.get(start..start + len) else { continue };
            let word = String::from_utf16_lossy(w);
            let repeated = unsafe { e.CorrectiveAction() }.is_ok_and(|a| a == CORRECTIVE_ACTION_DELETE);
            if out.iter().any(|m| m.word == word && m.repeated == repeated) {
                continue;
            }
            let suggestions = if repeated {
                Vec::new()
            } else {
                cache.entry(word.clone()).or_insert_with(|| unsafe { sc.Suggest(&HSTRING::from(word.as_str())) }.map(|s| strings(&s, 3)).unwrap_or_default()).clone()
            };
            out.push(Miss { word, suggestions, repeated });
        }
        Ok(out)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[cfg(windows)]
    #[test]
    fn finds_typos_and_repeated_words() {
        let r = check("en", &["This is teh answer.".into(), "It is is fine.".into(), "All good here.".into()]).unwrap();
        assert_eq!(r[0].len(), 1);
        assert_eq!(r[0][0].word, "teh");
        assert!(r[0][0].suggestions.iter().any(|s| s == "the"), "{:?}", r[0][0].suggestions);
        assert!(r[1].iter().any(|m| m.repeated && m.word == "is"), "{:?}", r[1]);
        assert!(r[2].is_empty(), "{:?}", r[2]);
    }

    #[cfg(not(windows))]
    #[test]
    fn says_windows_only_elsewhere() {
        assert!(check("en", &["teh".into()]).unwrap_err().contains("only on Windows"));
    }
}
