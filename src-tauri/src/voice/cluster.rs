use serde::{Deserialize, Serialize};
use super::embed::{CueEmbedding, Span};

pub(super) fn normalize(v: &mut [f32]) -> bool {
    let n = v.iter().map(|x| x * x).sum::<f32>().sqrt();
    if !n.is_finite() || n < 1e-6 {
        return false;
    }
    v.iter_mut().for_each(|x| *x /= n);
    true
}

pub(super) fn dot(a: &[f32], b: &[f32]) -> f32 {
    a.iter().zip(b).map(|(x, y)| x * y).sum()
}

pub fn agglomerate(embs: &[&[f32]], num: Option<usize>, threshold: f32) -> Vec<usize> {
    let n = embs.len();
    if n == 0 {
        return Vec::new();
    }
    let mut d = vec![0f32; n * n];
    for i in 0..n {
        for j in i + 1..n {
            let v = 1.0 - dot(embs[i], embs[j]);
            d[i * n + j] = v;
            d[j * n + i] = v;
        }
    }
    let mut size = vec![1usize; n];
    let mut alive = vec![true; n];
    let mut parent: Vec<usize> = (0..n).collect();
    let nearest = |d: &[f32], alive: &[bool], i: usize| -> (usize, f32) {
        let mut best = (usize::MAX, f32::INFINITY);
        for j in 0..n {
            if j != i && alive[j] && d[i * n + j] < best.1 {
                best = (j, d[i * n + j]);
            }
        }
        best
    };
    let mut nn: Vec<(usize, f32)> = (0..n).map(|i| nearest(&d, &alive, i)).collect();
    let mut clusters = n;
    let target = num.unwrap_or(1).max(1);
    while clusters > target {
        let (i, (j, dist)) = (0..n).filter(|&i| alive[i]).map(|i| (i, nn[i])).min_by(|a, b| a.1 .1.total_cmp(&b.1 .1)).unwrap();
        if j == usize::MAX || (num.is_none() && dist > threshold) {
            break;
        }
        let (si, sj) = (size[i] as f32, size[j] as f32);
        for k in 0..n {
            if alive[k] && k != i && k != j {
                let v = (si * d[i * n + k] + sj * d[j * n + k]) / (si + sj);
                d[i * n + k] = v;
                d[k * n + i] = v;
            }
        }
        alive[j] = false;
        size[i] += size[j];
        parent[j] = i;
        clusters -= 1;
        nn[i] = nearest(&d, &alive, i);
        for k in 0..n {
            if !alive[k] || k == i {
                continue;
            }
            if nn[k].0 == i || nn[k].0 == j {
                nn[k] = nearest(&d, &alive, k);
            } else if d[k * n + i] < nn[k].1 {
                nn[k] = (i, d[k * n + i]);
            }
        }
    }
    let root = |mut x: usize| {
        while parent[x] != x {
            x = parent[x];
        }
        x
    };
    let mut ids = std::collections::HashMap::new();
    (0..n)
        .map(|i| {
            let r = root(i);
            let next = ids.len();
            *ids.entry(r).or_insert(next)
        })
        .collect()
}

pub(super) fn centroid(vs: &[&[f32]]) -> Option<Vec<f32>> {
    let dim = vs.first()?.len();
    let mut c = vec![0f32; dim];
    for v in vs {
        c.iter_mut().zip(v.iter()).for_each(|(a, b)| *a += b);
    }
    normalize(&mut c).then_some(c)
}

pub(super) fn best_of(cents: &[Vec<f32>], v: &[f32]) -> Option<(usize, f32, f32)> {
    let mut sims: Vec<(usize, f32)> = cents.iter().enumerate().map(|(i, c)| (i, dot(c, v))).collect();
    sims.sort_by(|a, b| b.1.total_cmp(&a.1));
    let (bi, bs) = *sims.first()?;
    let second = sims.get(1).map(|x| x.1).unwrap_or(-1.0);
    Some((bi, bs, bs - second))
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct CueVoice {
    pub voice: Option<usize>,
    pub conf: f32,
    pub mixed: Vec<usize>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct VoiceInfo {
    pub cue_count: usize,
    pub speech_ms: u64,
    pub samples: Vec<usize>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct VoiceResult {
    pub voices: Vec<VoiceInfo>,
    pub cues: Vec<CueVoice>,
    pub reused: usize,
}

#[derive(Debug, Clone, Copy)]
pub struct ClusterOptions {
    pub num_voices: Option<usize>,
    pub threshold: f32,
}

pub(super) const RELIABLE_MS: u64 = 1_200;

pub(super) const MIN_VOICE_MS: u64 = 4_000;

pub(super) const CONF_MARGIN: f32 = 0.25;

pub(super) const MIXED_MARGIN: f32 = 0.08;

pub fn cluster(spans: &[Span], embs: &[CueEmbedding], opts: ClusterOptions) -> (Vec<VoiceInfo>, Vec<CueVoice>) {
    let len = |s: &Span| s.end.saturating_sub(s.start);
    let mut reliable: Vec<usize> = (0..spans.len()).filter(|&i| len(&spans[i]) >= RELIABLE_MS && embs[i].main.is_some()).collect();
    if reliable.len() < 2 {
        reliable = (0..spans.len()).filter(|&i| embs[i].main.is_some()).collect();
    }
    if reliable.is_empty() {
        return (Vec::new(), spans.iter().map(|_| CueVoice { voice: None, conf: 0.0, mixed: Vec::new() }).collect());
    }
    let vecs: Vec<&[f32]> = reliable.iter().map(|&i| embs[i].main.as_deref().unwrap()).collect();
    let num = opts.num_voices.map(|n| n.clamp(1, reliable.len()));
    let labels = agglomerate(&vecs, num, opts.threshold);
    let k = labels.iter().max().map(|m| m + 1).unwrap_or(0);
    let mut groups: Vec<Vec<usize>> = vec![Vec::new(); k];
    for (r, &l) in labels.iter().enumerate() {
        groups[l].push(reliable[r]);
    }
    let speech = |g: &[usize]| g.iter().map(|&i| len(&spans[i])).sum::<u64>();
    let cent_of = |g: &[usize]| centroid(&g.iter().map(|&i| embs[i].main.as_deref().unwrap()).collect::<Vec<_>>());
    if opts.num_voices.is_none() {
        loop {
            let big: Vec<usize> = (0..groups.len()).filter(|&g| speech(&groups[g]) >= MIN_VOICE_MS).collect();
            let Some(small) = (0..groups.len()).filter(|g| !big.contains(g) && !groups[*g].is_empty()).min_by_key(|&g| speech(&groups[g])) else { break };
            if big.is_empty() {
                break;
            }
            let c = cent_of(&groups[small]).unwrap_or_default();
            let target = big.iter().copied().max_by(|&a, &b| {
                let ca = cent_of(&groups[a]).unwrap_or_default();
                let cb = cent_of(&groups[b]).unwrap_or_default();
                dot(&ca, &c).total_cmp(&dot(&cb, &c))
            });
            let Some(t) = target else { break };
            let moved = std::mem::take(&mut groups[small]);
            groups[t].extend(moved);
        }
        groups.retain(|g| !g.is_empty());
    }
    groups.sort_by_key(|g| std::cmp::Reverse(speech(g)));
    let cents: Vec<Vec<f32>> = groups.iter().map(|g| cent_of(g).unwrap_or_default()).collect();

    let mut cues = Vec::with_capacity(spans.len());
    for e in embs {
        let Some(main) = &e.main else {
            cues.push(CueVoice { voice: None, conf: 0.0, mixed: Vec::new() });
            continue;
        };
        let (v, _sim, margin) = best_of(&cents, main).unwrap();
        let conf = if cents.len() < 2 { 1.0 } else { (margin / CONF_MARGIN).clamp(0.0, 1.0) };
        let mut runs: Vec<(usize, usize)> = Vec::new();
        for (_, sv) in &e.subs {
            if let Some((b, _, m)) = best_of(&cents, sv) {
                if m < MIXED_MARGIN {
                    continue;
                }
                match runs.last_mut() {
                    Some(last) if last.0 == b => last.1 += 1,
                    _ => runs.push((b, 1)),
                }
            }
        }
        let strong: Vec<usize> = runs.iter().filter(|r| r.1 >= 2).map(|r| r.0).collect();
        let mut mixed: Vec<usize> = Vec::new();
        for s in strong {
            if mixed.last() != Some(&s) {
                mixed.push(s);
            }
        }
        if mixed.len() < 2 {
            mixed.clear();
        }
        cues.push(CueVoice { voice: Some(v), conf, mixed });
    }
    let voices = groups
        .iter()
        .enumerate()
        .map(|(gi, g)| {
            let members: Vec<usize> = (0..spans.len()).filter(|&i| cues[i].voice == Some(gi)).collect();
            let mut cand: Vec<(usize, f32)> = g.iter().filter(|&&i| cues[i].mixed.is_empty()).map(|&i| (i, dot(&cents[gi], embs[i].main.as_deref().unwrap()))).collect();
            cand.sort_by(|a, b| b.1.total_cmp(&a.1));
            VoiceInfo {
                cue_count: members.len(),
                speech_ms: members.iter().map(|&i| len(&spans[i])).sum(),
                samples: cand.iter().take(3).map(|c| c.0).collect(),
            }
        })
        .collect();
    (voices, cues)
}
