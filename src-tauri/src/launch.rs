use std::path::Path;
use std::sync::Mutex;

#[derive(Default)]
pub struct LaunchPath(pub Mutex<Option<String>>);

pub fn pick(args: &[String], cwd: &str) -> Option<String> {
    let arg = args.iter().skip(1).rev().find(|a| !a.is_empty() && !a.starts_with('-'))?;
    let p = Path::new(arg);
    let full = if p.is_absolute() || cwd.is_empty() { p.to_path_buf() } else { Path::new(cwd).join(p) };
    Some(full.to_string_lossy().into_owned())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn s(v: &[&str]) -> Vec<String> {
        v.iter().map(|x| x.to_string()).collect()
    }

    #[test]
    fn picks_the_file_argument() {
        assert_eq!(pick(&s(&["app"]), "/w"), None);
        assert_eq!(pick(&s(&["app", "--flag"]), "/w"), None);
        assert_eq!(pick(&s(&["app", "/a/b.scenescribe"]), "/w").as_deref(), Some("/a/b.scenescribe"));
        assert_eq!(pick(&s(&["app", "b.scenescribe", "--x"]), "/w").as_deref(), Some(Path::new("/w").join("b.scenescribe").to_str().unwrap()));
    }
}
