"use strict";

// Text, names and pictures for the workloads. Everything is made up here from a fixed seed, so every load of a page in
// every engine has the same content, and none of it comes from a real site.
//
// The words follow the statistics of real text, not its meaning: a few short words are very common, and most of the
// vocabulary is rare. A page that repeats thirty words would flatter every cache of shaped text.

const C = (function () {
    let state = 0x2545f491;

    function random() {
        state = (state + 0x6d2b79f5) | 0;
        let t = Math.imul(state ^ (state >>> 15), 1 | state);
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    }

    const int = (low, high) => low + Math.floor(random() * (high - low + 1));
    const pick = (list) => list[Math.floor(random() * list.length)];
    const chance = (probability) => random() < probability;
    const times = (count, make) => Array.from({ length: count }, (_, i) => make(i)).join("");
    const capitalize = (word) => word[0].toUpperCase() + word.slice(1);

    const COMMON = ("the of and to in a is that for it as was with be by on not he this are or his from at which but have an " +
        "had they you were their one all we can her has there been if more when will would who so no out up into them then " +
        "she many some these two may other do any first its new only over such our also after most made between about where " +
        "through long year each part under while found used often large early near later small several around during").split(" ");

    const ONSETS = "b c d f g h l m n p r s t v w br ch cl cr dr fl gr pl pr sc sh sl sp st str th tr".split(" ");
    const NUCLEI = "a e i o u a e i o ai ea ee io ou".split(" ");
    const CODAS = ["", "", "", "l", "n", "r", "s", "t", "m", "nd", "nt", "rn", "st", "ck", "ng"];
    const ENDINGS = ["", "", "", "s", "ed", "ing", "er", "ion", "al", "ment", "ity", "ly", "able", "ous"];

    function invent(syllables) {
        let word = "";
        for (let i = 0; i < syllables; i++)
            word += pick(ONSETS) + pick(NUCLEI) + (i === syllables - 1 || chance(0.3) ? pick(CODAS) : "");
        return word;
    }

    const RARE = Array.from({ length: 4000 }, () => invent(pick([1, 1, 2, 2, 2, 3])) + pick(ENDINGS));
    const NAMES = Array.from({ length: 600 }, () => capitalize(invent(pick([1, 2, 2, 3]))));

    function word() {
        // The square makes the front of the list common and its end rare.
        const u = random();
        return u < 0.45 ? COMMON[Math.floor((u / 0.45) ** 2 * COMMON.length)] : RARE[Math.floor(random() ** 2 * RARE.length)];
    }

    const words = (count) => Array.from({ length: count }, word).join(" ");
    const title = (count) => Array.from({ length: count }, () => chance(0.3) ? pick(NAMES) : capitalize(pick(RARE))).join(" ");
    const name = () => `${pick(NAMES)} ${pick(NAMES)}`;
    const number = (low, high) => int(low, high).toLocaleString("en-US");
    const date = () => `${int(1, 28)} ${pick(["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"])} ${int(1900, 2025)}`;

    function sentenceWith(decorate) {
        const count = int(6, 28);
        const parts = [];
        for (let i = 0; i < count; i++) {
            let next = chance(0.06) ? pick(NAMES) : chance(0.02) ? number(2, 90000) : chance(0.012) ? `${word()}-${word()}-${word()}` : word();
            next = decorate(next);
            if (i < count - 1 && chance(0.07))
                next += pick([",", ",", ",", ";", ":", " –"]);
            parts.push(next);
        }
        const text = parts.join(" ");
        return (text[0] === "<" ? text : capitalize(text)) + ".";
    }

    const sentence = () => sentenceWith((next) => next);
    const paragraph = (count) => Array.from({ length: count }, sentence).join(" ");

    let reference = 0;

    // A paragraph as an encyclopedia has them: a link every dozen words, some bold and italic, and reference marks.
    function richParagraph(count) {
        return Array.from({ length: count }, () => {
            const text = sentenceWith((next) => {
                const u = random();
                if (u < 0.075)
                    return `<a href="#">${next}${chance(0.5) ? " " + pick(NAMES) : ""}</a>`;
                if (u < 0.085)
                    return `<i>${next}</i>`;
                return u < 0.09 ? `<b>${next}</b>` : next;
            });
            let marks = "";
            for (let i = pick([0, 0, 1, 1, 2, 3]); i > 0; i--) {
                reference++;
                marks += `<sup class="reference" id="cite_ref-${reference}"><a href="#cite_note-${reference}"><span>[</span>${reference}<span>]</span></a></sup>`;
            }
            return text + marks;
        }).join(" ");
    }

    // The pictures are made by tools/make-images.py.
    const image = (index) => `images/${(index % 8) + 1}.png`;

    function mount(html, selector = "body") {
        document.querySelector(selector).insertAdjacentHTML("beforeend", html);
    }

    return { random, int, pick, chance, times, word, words, title, name, number, date, sentence, paragraph, richParagraph, image, mount, capitalize };
})();
