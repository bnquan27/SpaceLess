use std::{ops::Range, rc::Rc};

use gpui::{App, SharedString};
use gpui_component::input::SpellChecker;
use windows::{
    Win32::{
        Globalization::{ISpellChecker, ISpellCheckerFactory, SpellCheckerFactory},
        System::Com::{CLSCTX_INPROC_SERVER, CoCreateInstance, CoTaskMemFree},
    },
    core::{HSTRING, PWSTR},
};

use crate::design::looks;

const GUESSES: usize = 5;

struct Speller {
    vietnamese: Option<ISpellChecker>,
    english: Option<ISpellChecker>,
}

thread_local! {
    static SPELLER: std::cell::RefCell<std::rc::Weak<Speller>> = const { std::cell::RefCell::new(std::rc::Weak::new()) };
}

fn speller() -> Rc<Speller> {
    SPELLER.with(|slot| {
        if let Some(existing) = slot.borrow().upgrade() {
            return existing;
        }
        let opened = Rc::new(Speller::open());
        slot.replace(Rc::downgrade(&opened));
        opened
    })
}

pub fn checker() -> Option<Rc<dyn SpellChecker>> {
    (!looks().unchecked).then(|| speller() as Rc<dyn SpellChecker>)
}

pub fn knows_vietnamese() -> bool {
    speller().vietnamese.is_some()
}

fn taken(text: PWSTR) -> String {
    let value = unsafe { text.to_string() }.unwrap_or_default();
    unsafe { CoTaskMemFree(Some(text.0.cast())) };
    value
}

fn vietnamese(text: &str) -> bool {
    text.chars()
        .any(|c| matches!(c, 'À'..='ỹ') && c.is_alphabetic())
}

fn bytes(text: &str, start: usize, length: usize) -> Range<usize> {
    let mut units = 0;
    let mut range = text.len()..text.len();
    for (at, c) in text.char_indices() {
        if units == start {
            range.start = at
        }
        if units == start + length {
            range.end = at;
            break;
        }
        units += c.len_utf16();
    }
    range
}

impl Speller {
    fn open() -> Self {
        let factory: Option<ISpellCheckerFactory> =
            unsafe { CoCreateInstance(&SpellCheckerFactory, None, CLSCTX_INPROC_SERVER) }.ok();
        let open = |tag: &str| unsafe {
            let (factory, tag) = (factory.as_ref()?, HSTRING::from(tag));
            let supported = factory.IsSupported(&tag).ok()?.as_bool();
            supported.then(|| factory.CreateSpellChecker(&tag).ok())?
        };
        Self {
            vietnamese: open("vi-VN"),
            english: open("en-US"),
        }
    }

    fn open_checkers(&self) -> impl Iterator<Item = &ISpellChecker> {
        self.vietnamese.iter().chain(&self.english)
    }
}

fn errors(checker: &ISpellChecker, text: &str) -> Vec<Range<usize>> {
    let mut found = Vec::new();
    let Ok(errors) = (unsafe { checker.Check(&HSTRING::from(text)) }) else {
        return found;
    };
    let mut error = None;
    while unsafe { errors.Next(&mut error) }.is_ok()
        && let Some(error) = error.take()
    {
        let place = unsafe { error.StartIndex().and_then(|at| Ok((at, error.Length()?))) };
        if let Ok((start, length)) = place {
            found.push(bytes(text, start as usize, length as usize))
        }
    }
    found
}

impl SpellChecker for Speller {
    fn misspelled_words(&self, text: &str, _: &App) -> Vec<Range<usize>> {
        if self.vietnamese.is_none() && vietnamese(text) {
            return Vec::new();
        }
        self.open_checkers()
            .map(|checker| errors(checker, text))
            .reduce(|found, other| {
                found
                    .into_iter()
                    .filter(|range| other.contains(range))
                    .collect()
            })
            .unwrap_or_default()
    }

    fn guesses(&self, word: &str, _: &App) -> Vec<SharedString> {
        let mut guesses = Vec::new();
        for checker in self.open_checkers() {
            let Ok(list) = (unsafe { checker.Suggest(&HSTRING::from(word)) }) else {
                continue;
            };
            let mut next = [PWSTR::null()];
            while guesses.len() < GUESSES
                && unsafe { list.Next(&mut next, None) }.is_ok()
                && !next[0].is_null()
            {
                guesses.push(taken(std::mem::replace(&mut next[0], PWSTR::null())).into())
            }
        }
        guesses
    }

    fn learn(&self, word: &str, _: &mut App) {
        if let Some(checker) = self.open_checkers().next() {
            let _ = unsafe { checker.Add(&HSTRING::from(word)) };
        }
    }
}

#[test]
fn places_count_utf16_units_and_vietnamese_is_recognised() {
    assert_eq!(bytes("😀 helo", 3, 4), 5..9);
    assert_eq!(bytes("helo ạ", 0, 4), 0..4);
    assert_eq!(bytes("ạ helo", 2, 4), 4..8);
    assert!(vietnamese("Hẹn gặp bạn"));
    assert!(!vietnamese("See you 😀 × 2"));
}
