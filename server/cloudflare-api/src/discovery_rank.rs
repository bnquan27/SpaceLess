use std::collections::{BTreeMap, BTreeSet};

#[derive(Default)]
pub(super) struct Profile(BTreeMap<String, (f64, bool, BTreeSet<i32>)>);

impl Profile {
    pub fn learn(&mut self, labels: Vec<String>, age: i32, points: i32) {
        let weight = match age {
            0..=2 => 1.,
            3..=6 => 0.8,
            7..=13 => 0.5,
            14..=29 => 0.2,
            _ => return,
        };
        for label in labels {
            let e = self.0.entry(label).or_default();
            e.0 += points as f64 * weight;
            e.1 |= points >= 4;
            e.2.insert(age);
        }
    }
    fn affinity(&self, labels: &[String]) -> (f64, bool) {
        labels
            .iter()
            .filter_map(|l| self.0.get(l))
            .fold((0., false), |(s, f), (p, j, d)| {
                (
                    s.max((p / 6.).min(1.)),
                    f || *j || (d.len() >= 2 && *p >= 2.),
                )
            })
    }
}

#[cfg_attr(test, derive(serde::Deserialize))]
pub(super) struct Card {
    pub topics: Vec<String>,
    pub tags: Vec<String>,
    pub members: i64,
    pub active: i64,
    pub prev: i64,
    pub history_days: i32,
    pub listed: i64,
}
impl Card {
    fn scores(&self, p: &Profile) -> (bool, [f64; 4]) {
        let (c, cf) = p.affinity(&self.topics);
        let (t, tf) = p.affinity(&self.tags);
        let a = self.active as f64 / (self.members + 5) as f64;
        let g = if self.history_days >= 14 {
            (self.active - self.prev).max(0) as f64 / (self.active + self.prev + 5) as f64
        } else {
            0.
        };
        (
            cf || tf,
            [
                50. * c + 30. * t + 15. * a + 5. * g,
                a,
                g,
                self.listed as f64,
            ],
        )
    }
}

pub(super) fn rank(cards: &[Card], profile: &Profile) -> Vec<(usize, &'static str)> {
    let scores: Vec<_> = cards.iter().map(|c| c.scores(profile)).collect();
    let cold = !scores.iter().any(|s| s.0);
    let mut queues = std::array::from_fn::<_, 4, _>(|mode| {
        let mut groups = BTreeMap::<(bool, &str), Vec<usize>>::new();
        for (i, card) in cards.iter().enumerate() {
            for topic in &card.topics {
                groups.entry((scores[i].0, topic)).or_default().push(i);
            }
        }
        for group in groups.values_mut() {
            group.sort_unstable_by_key(|&i| {
                let s = scores[i].1;
                (
                    s[mode].to_bits(),
                    if mode == 2 { s[1].to_bits() } else { 0 },
                    std::cmp::Reverse(i),
                )
            });
        }
        groups
    });
    let mut used = vec![false; cards.len()];
    let mut seen = BTreeSet::new();
    (0..cards.len())
        .map(|i| {
            let slot = i % 10;
            if slot == 0 {
                seen.clear();
            }
            let (mode, reason) = match slot {
                1 | 4 | 7 if cold => (1, "Đa dạng chủ đề"),
                6 if cold => (2, "Xu hướng"),
                3 => (2, "Xu hướng"),
                8 => (3, "Mới công bố"),
                _ if cold => (1, "Đang hoạt động"),
                _ => (0, "Hợp sở thích"),
            };
            let diverse = cold && matches!(slot, 1 | 4 | 7);
            let best = queues[mode]
                .iter_mut()
                .filter_map(|(&(_, topic), group)| {
                    while group.last().is_some_and(|&k| used[k]) {
                        group.pop();
                    }
                    group.last().map(|&k| (k, !seen.contains(topic)))
                })
                .max_by_key(|&(k, novel)| {
                    let (f, s) = scores[k];
                    (
                        f == (mode == 0),
                        diverse && novel,
                        s[mode].to_bits(),
                        if mode == 2 { s[1].to_bits() } else { 0 },
                        novel,
                        std::cmp::Reverse(k),
                    )
                })
                .unwrap()
                .0;
            used[best] = true;
            seen.extend(cards[best].topics.iter().map(String::as_str));
            (
                best,
                if !cold && scores[best].0 != (mode == 0) {
                    "Gợi ý khác"
                } else {
                    reason
                },
            )
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    fn card(topic: &str, active: i64) -> Card {
        Card {
            topics: vec![topic.into()],
            tags: vec![],
            members: 3,
            active,
            prev: active,
            history_days: 20,
            listed: 1,
        }
    }

    #[test]
    fn equal_scores_prefer_unseen_topics_and_growth_ties_use_activity() {
        let mut profile = Profile::default();
        profile.learn(vec!["a".into(), "b".into()], 0, 6);
        let cards = [
            card("a", 1),
            card("a", 1),
            card("b", 1),
            card("x", 0),
            card("y", 2),
        ];
        let order = rank(&cards, &profile);
        assert_eq!(
            order.iter().map(|r| r.0).collect::<Vec<_>>(),
            [0, 2, 1, 4, 3]
        );
        assert!(rank(&[], &profile).is_empty());
    }

    #[test]
    fn shared_wasm_fixture() {
        #[derive(serde::Deserialize)]
        struct Fixture {
            topics: Vec<String>,
            cards: Vec<Card>,
            order: Vec<usize>,
        }
        let fixture: Fixture =
            serde_json::from_str(include_str!("../discovery-ranking.json")).unwrap();
        let mut profile = Profile::default();
        profile.learn(fixture.topics, 0, 6);
        let order = rank(&fixture.cards, &profile)
            .into_iter()
            .map(|r| r.0)
            .collect::<Vec<_>>();
        assert_eq!(order, fixture.order);
    }

    #[test]
    fn ratio_and_expiry() {
        let mut p = Profile::default();
        p.learn(vec!["a".into()], 30, 6);
        assert!(p.0.is_empty());
        p.learn(vec!["a".into()], 0, 6);
        let cards: Vec<_> = (0..20)
            .map(|i| Card {
                topics: vec![if i < 10 { "a" } else { "b" }.into()],
                tags: vec![],
                members: 8,
                active: 4,
                prev: 1,
                history_days: i,
                listed: 20 - i as i64,
            })
            .collect();
        let result = rank(&cards, &p);
        assert_eq!(result[..10].iter().filter(|r| r.0 < 10).count(), 8);
        assert_eq!(result[8].0, 10);
        assert_eq!(
            result.iter().map(|r| r.0).collect::<BTreeSet<_>>().len(),
            20
        );
    }
}
