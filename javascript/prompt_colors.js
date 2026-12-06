// Prompt Colors: colors special characters and words in the prompt fields.
//
// WHAT IS COLORED
//   { } ( ) [ ] < >   brackets (each type has its own color, the text between < > too)
//   |                 the pipe
//   %{ ... }          a Dynamic Prompts wrap command: everything up to the } gets one color
//   $style            a style variable: the $ and the style name get the same color
//   ${name=value}     a Dynamic Prompts variable: everything up to the } gets the same color
//   :1.2              a colon with a number behind it (weights)
//   75 token blocks   a horizontal line over the text line where a block of 75 tokens starts
//                     (75 is the default, the size can be changed in the settings)
//                     (the server counts the tokens, see scripts/prompt_colors_chunks.py)
//   BREAK, AND, ...   keywords (the list is in the settings)
//   empty commas      a comma that only has spaces between it and the comma before (,, or , ,)
//                     gets the "bracket unbalanced" color, the first comma stays normal
//   extra spaces      spaces at the end of a line get the "bracket unbalanced" color as background.
//                     Inside a line the first space of a row is normal, the second and the following
//                     ones get the background. A row of spaces where the cursor is is not marked.
//   bracket pair      when the cursor is directly before or after a bracket, this bracket and its
//                     partner get a frame (the color is in the settings, an empty or invalid color = off)
//   __name__          wildcards (from the first __ to the next __)
//   hover popup       when the mouse rests on a word, a popup shows its tag, category, posts and aliases
//                     from the tag file of this extension (see scripts/prompt_colors_tags.py)
//   # ... and // ...  comment until the end of the line
//   /* ... */         comment (can be over several lines)
//
// WHERE THE COLORS ARE SET
//   In the WebUI:  Settings -> Extensions -> Prompt Colors
//   (the default colors are in scripts/prompt_colors_settings.py)
//
// HOW IT WORKS
//   A text field cannot show colored text. So a second element (the "backdrop")
//   is placed behind the field. It shows the same text, but with colored
//   characters. The text of the real field is made invisible, only the cursor
//   and the selection stay visible.
//
// THE PARTS OF THIS FILE
//   1. Fixed values       lists and names that never change
//   2. Small helpers      tiny functions that are used in many places
//   3. Colors             writes the colors from the settings into the page (css)
//   4. Find the colors    decides which character gets which color
//   5. Make the html      turns the text and the colors into html for the backdrop
//   6. The backdrop       puts the backdrop behind a prompt field and keeps it up to date
//   7. The timer          checks the fields now and then
//   8. The settings page  colors the color fields of the settings page
//   9. Start              what runs when the page is loaded

(function () {

    // ===============================================================
    // 1. Fixed values
    // ===============================================================

    // how long to wait after typing before the blocks of 75 tokens are asked from the server (ms)
    const CHUNK_DELAY_MS = 400;

    // the prompt fields that get colored (ids in the WebUI)
    const FIELD_IDS = [
        "txt2img_prompt", "txt2img_neg_prompt",
        "img2img_prompt", "img2img_neg_prompt",
        "hires_prompt", "hires_neg_prompt",
    ];

    // names of the colors (same names as in scripts/prompt_colors_settings.py)
    const COLOR_NAMES = ["curly", "round", "square", "angle", "pipe", "dollar", "percent", "comment", "wildcard", "keyword", "weight", "error"];

    // all settings fields that are painted with the color written in them
    // (the colors above, the line color of the 75 token blocks and the color of the bracket pair)
    const PAINTED_SETTINGS = [...COLOR_NAMES, "chunk_line_color", "pair_highlight_color"];

    // characters that stand alone and need no partner: character -> color name
    // ($ and % are not here: they are handled together with the text behind them)
    const SINGLE = { "|": "pipe" };

    // a style name behind a $ ends at a space or at one of these characters
    const STYLE_END_CHARS = " \t\n\r,|$[](){}<>:";

    // opening brackets: character -> color name
    const OPENING = { "{": "curly", "(": "round", "[": "square", "<": "angle" };

    // closing brackets: character -> the opening bracket that belongs to it
    const CLOSING = { "}": "{", ")": "(", "]": "[", ">": "<" };

    // letters, digits and _  (to find out if a keyword is a whole word)
    const WORD_CHARS = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789_";

    // the backdrop must look exactly like the field, so these styles are copied from the field
    const COPIED_STYLES = [
        "fontFamily", "fontSize", "fontWeight", "fontStyle", "lineHeight", "letterSpacing",
        "wordSpacing", "textIndent", "tabSize", "textTransform",
        "paddingTop", "paddingRight", "paddingBottom", "paddingLeft", "borderRadius",
    ];


    // ===============================================================
    // 2. Small helpers
    // ===============================================================

    // the page of the WebUI (all fields are searched in here)
    function getRoot() {
        if (typeof gradioApp === "function") {
            return gradioApp();
        }
        return document;
    }

    // ALL settings of this extension are read only ONCE: the first time the WebUI has loaded them.
    // This copy is used from then on. A changed setting is used after the page is loaded again (F5).
    let settings = null;    // null = not read yet

    // gives the copy of the settings, or null if the WebUI has not loaded them yet
    function getSettings() {
        if (settings !== null) {
            return settings;    // read already
        }
        if (typeof opts === "undefined" || !("prompt_colors_error" in opts)) {
            return null;    // the WebUI has not loaded the settings yet
        }

        settings = {};
        for (const key in opts) {
            if (!key.startsWith("prompt_colors_")) {
                continue;
            }
            settings[key] = opts[key];
        }
        return settings;
    }

    // the value of one setting, for example getSetting("timer") is the setting prompt_colors_timer
    // (undefined if the settings are not loaded yet)
    function getSetting(name) {
        const all = getSettings();
        if (all === null) {
            return undefined;
        }
        return all["prompt_colors_" + name];
    }

    // a setting that is a number of 0 or more, or -1 = off
    // empty, not a number and negative values are off too
    function getNumberOrOff(name) {
        const raw = getSetting(name);
        if (raw === undefined || raw === null || String(raw).trim() === "") {
            return -1;    // not loaded, or an empty field (Number("") would give 0, so it is checked first)
        }
        const value = Number(raw);
        if (!(value >= 0)) {
            return -1;    // not a number, or negative
        }
        return value;
    }

    // the text of the keywords setting, for example "BREAK, AND, ADDCOMM"
    function getKeywordSetting() {
        if (getSettings() === null) {
            return "";    // the settings are not loaded yet
        }
        return String(getSetting("keywords") || "");
    }

    // the keywords as a list, for example ["BREAK", "AND", "ADDCOMM"]
    function getKeywords() {
        const keywords = [];
        const words = getKeywordSetting().split(",");    // cut the text at every comma

        for (const word of words) {
            const clean = word.trim();    // remove the spaces around the word
            if (clean !== "") {
                keywords.push(clean);     // empty entries are skipped
            }
        }
        return keywords;
    }

    // how many tokens one block has, from the settings (default 75)
    // gives 0 if the lines are switched off (field is 0, empty, or not a number)
    function getChunkSize() {
        if (getSettings() === null) {
            return 75;
        }

        const size = Math.floor(Number(getSetting("chunk_size")));
        if (!(size >= 1)) {
            return 0;    // not a number, empty, or less than 1 = off
        }
        return size;
    }

    // one text that changes when the line color or the block size changes
    // ("" = no line is shown). It is used to find out if the backdrop must be built again.
    function getChunkKey() {
        const color = getChunkLineColor();
        if (color === "") {
            return "";
        }
        return color + "|" + getChunkSize();
    }

    // the color of the line at the start of every block of 75 tokens
    // gives "" (= no line) if the blocks are switched off (size 0) or the color is not valid
    function getChunkLineColor() {
        if (getSettings() === null || getChunkSize() === 0) {
            return "";
        }

        const value = String(getSetting("chunk_line_color") || "").trim();
        if (value === "" || !CSS.supports("color", value)) {
            return "";
        }
        return value;
    }

    // the color of the bracket pair at the cursor, from the settings
    // gives "" (= no highlight) if the color is empty or not valid
    function getPairColor() {
        if (getSettings() === null) {
            return "";    // the settings are not loaded yet
        }

        const value = String(getSetting("pair_highlight_color") || "").trim();
        if (value === "" || !CSS.supports("color", value)) {
            return "";
        }
        return value;
    }

    // the position of the cursor in a field, or -1 if there is no cursor:
    // the field has no focus, or a part of the text is selected
    function getCursorPosition(field) {
        const textarea = field.textarea;
        if (document.activeElement !== textarea || textarea.selectionStart !== textarea.selectionEnd) {
            return -1;
        }
        return textarea.selectionStart;
    }

    // is this character a letter, a digit or _ ?
    // (for a position outside of the text the character is "undefined", that is no letter)
    function isWordChar(ch) {
        if (ch === undefined) {
            return false;
        }
        return WORD_CHARS.includes(ch);
    }

    // html needs a replacement for these three characters, otherwise they are taken as html code
    function escapeChar(ch) {
        if (ch === "&") return "&amp;";
        if (ch === "<") return "&lt;";
        if (ch === ">") return "&gt;";
        return ch;
    }

    // the same for a whole text
    function escapeText(text) {
        let result = "";
        for (const ch of text) {
            result += escapeChar(ch);
        }
        return result;
    }

    // gives the characters from position "from" to position "to" (both included) a color
    // colorOf is the list with one color name for every character of the text
    function paint(colorOf, from, to, colorName) {
        for (let k = from; k <= to; k++) {
            colorOf[k] = colorName;
        }
    }

    // "openPosition" is the position of a { in the text. This returns the position of the }
    // that closes it, or -1 if there is none.
    // Curly brackets can be nested, like {a={x|y}}, so we count:
    // every { adds one, every } removes one, when the count is zero we are at the end.
    function findClosingBrace(text, openPosition) {
        let depth = 0;
        for (let k = openPosition; k < text.length; k++) {
            if (text[k] === "{") {
                depth++;
            }
            if (text[k] === "}") {
                depth--;
                if (depth === 0) {
                    return k;
                }
            }
        }
        return -1;
    }

    // if a number (like 1.2, .5 or -0.3) starts at position "start", this returns the position
    // right behind the number. If there is no number it returns -1.
    function findNumberEnd(text, start) {
        let end = start;

        if (text[end] === "-") {
            end++;    // a negative number
        }

        let hasDigit = false;
        // go on as long as there are digits or a dot
        while (text[end] !== undefined && "0123456789.".includes(text[end])) {
            if (text[end] !== ".") {
                hasDigit = true;
            }
            end++;
        }

        // only dots (or nothing at all) is not a number
        if (hasDigit) {
            return end;
        }
        return -1;
    }


    // ===============================================================
    // 3. Colors: writes the colors from the settings into the page
    // ===============================================================

    // the colors are written as css into a <style> element, one line per color, for example:
    //     .pc-curly { color: #ffd700; }
    // Later every colored character gets the class "pc-curly" (see part 5).
    let colorsApplied = false;    // the colors are written only once (see getSettings)

    function applyColors() {
        if (getSettings() === null || colorsApplied) {
            return;    // the settings are not loaded yet, or the colors are written already
        }
        colorsApplied = true;

        // css for the field and the backdrop behind it
        let css = `
            .pc-field { background: transparent !important; -webkit-text-fill-color: transparent; position: relative; z-index: 1; }
            .pc-backdrop { position: absolute; overflow: hidden; pointer-events: none; z-index: 0;
                           white-space: pre-wrap; overflow-wrap: break-word; background: var(--input-background-fill, transparent); }
        `;

        // one css line per color
        // (no bold: bold letters are wider, then the text would no longer fit the field)
        for (const name of COLOR_NAMES) {
            const value = String(getSetting(name) || "").trim();

            // empty or not a valid color: no css line, so these characters are not colored
            if (value === "" || !CSS.supports("color", value)) {
                continue;
            }

            css += `.pc-${name} { color: ${value}; }\n`;
        }

        // extra spaces (see findMarkedSpaces): the background has the color of "bracket unbalanced"
        // (if that color is empty or not valid, the spaces are not marked)
        const errorColor = String(getSetting("error") || "").trim();
        if (errorColor !== "" && CSS.supports("color", errorColor)) {
            css += `.pc-trailing { background: ${errorColor}; }
`;
        }

        // the bracket pair at the cursor: a frame.
        // The frame is an "outline" (it takes no room, so the text does not move).
        const pairColor = getPairColor();
        if (pairColor !== "") {
            css += `.pc-pair { outline: 1px solid ${pairColor}; outline-offset: -1px; border-radius: 2px; }
`;
        }

        // a horizontal line over the whole width of the field, at the top of the text line
        // where a block of 75 tokens starts. The line is an extra element in front of the first
        // character (absolute = it takes no room, so the text does not move). It is placed
        // relative to the backdrop, so left: 0 and right: 0 are the two sides of the field.
        const lineColor = getChunkLineColor();
        if (lineColor !== "") {
            css += `.pc-chunk-start::before { content: ""; position: absolute; left: 0; right: 0; height: 2px; background: ${lineColor}; }
`;
        }

        // put the css into a <style> element (it is created the first time)
        let style = document.getElementById("prompt-colors-style");
        if (!style) {
            style = document.createElement("style");
            style.id = "prompt-colors-style";
            document.head.appendChild(style);
        }
        style.textContent = css;
    }


    // ===============================================================
    // 4. Find the colors
    // ===============================================================
    //
    // findColors() looks at the text from left to right, character by character.
    // At every position it tries the rules one after the other (comment, wildcard, ...).
    // Every rule is a small function:
    //   - it checks if its thing starts at this position,
    //   - if yes: it colors the characters and returns HOW MANY characters it colored,
    //   - if no: it returns 0, then the next rule is tried.

    // rule: a comment with # or // until the end of the line
    function colorLineComment(text, i, colorOf) {
        const startsWithHash = text[i] === "#";
        const startsWithSlashes = text[i] === "/" && text[i + 1] === "/";
        if (!startsWithHash && !startsWithSlashes) {
            return 0;
        }

        // the comment ends before the next new line (or at the end of the text)
        let lineEnd = text.indexOf("\n", i);
        if (lineEnd === -1) {
            lineEnd = text.length;
        }

        paint(colorOf, i, lineEnd - 1, "comment");
        return lineEnd - i;
    }

    // rule: a comment from /* to */ (can be over several lines)
    function colorBlockComment(text, i, colorOf) {
        if (text[i] !== "/" || text[i + 1] !== "*") {
            return 0;
        }

        // position of the next */ (a /* without a */ is not a comment)
        const end = text.indexOf("*/", i + 2);
        if (end === -1) {
            return 0;
        }

        paint(colorOf, i, end + 1, "comment");    // end + 1 is the position of the "/" of "*/"
        return end + 2 - i;
    }

    // rule: a wildcard from the first __ to the next __ (in the same line)
    function colorWildcard(text, i, colorOf) {
        if (text[i] !== "_" || text[i + 1] !== "_") {
            return 0;
        }

        const end = text.indexOf("__", i + 2);    // position of the next __
        if (end === -1 || end === i + 2) {
            return 0;    // no closing __, or nothing between the __ and the __
        }

        // is there a new line between the two __ ?
        const lineEnd = text.indexOf("\n", i);
        if (lineEnd !== -1 && lineEnd < end) {
            return 0;
        }

        paint(colorOf, i, end + 1, "wildcard");
        return end + 2 - i;
    }

    // rule: a keyword like BREAK or AND
    function colorKeyword(text, i, colorOf, keywords) {
        for (const word of keywords) {
            const startsHere = text.startsWith(word, i);                 // the text has this word at position i
            const wordBegins = !isWordChar(text[i - 1]);                 // not a letter before it: "XAND" is not "AND"
            const wordEnds = !isWordChar(text[i + word.length]);         // not a letter behind it: "ANDY" is not "AND"

            if (startsHere && wordBegins && wordEnds) {
                paint(colorOf, i, i + word.length - 1, "keyword");
                return word.length;
            }
        }
        return 0;
    }

    // rule: a colon with a number behind it, for example :1.2 in (word:1.2)
    function colorWeight(text, i, colorOf) {
        if (text[i] !== ":") {
            return 0;
        }

        // spaces after the colon are allowed
        let numberStart = i + 1;
        while (text[numberStart] === " ") {
            numberStart++;
        }

        const numberEnd = findNumberEnd(text, numberStart);
        if (numberEnd === -1) {
            return 0;    // a colon without a number is normal text
        }

        paint(colorOf, i, numberEnd - 1, "weight");    // the colon, the spaces and the number
        return numberEnd - i;
    }

    // the three kinds of $ that are colored together with the text behind them.
    // They are used by colorStyleVariable() below. Each one gets the position "i" of the $
    // and returns how many characters it colored.

    // ${name=value} or ${name}: color everything up to the closing curly bracket
    function colorDynamicVariable(text, i, colorOf) {
        const close = findClosingBrace(text, i + 1);    // i + 1 is the position of the {
        if (close === -1) {
            colorOf[i] = "dollar";    // no closing bracket: only the dollar sign
            return 1;
        }

        paint(colorOf, i, close, "dollar");
        return close + 1 - i;
    }

    // $(my style) or $1(my style): color everything up to the closing round bracket
    // "nameStart" is the position of the ( (behind the $ and the part number)
    function colorStyleInBrackets(text, i, nameStart, colorOf) {
        const close = text.indexOf(")", nameStart + 1);
        const lineEnd = text.indexOf("\n", i);
        const sameLine = lineEnd === -1 || close < lineEnd;    // the ) must be in the same line

        if (close === -1 || !sameLine) {
            colorOf[i] = "dollar";    // no closing bracket: only the dollar sign
            return 1;
        }

        paint(colorOf, i, close, "dollar");
        return close + 1 - i;
    }

    // $style: color the $ and go on until the name ends
    function colorSimpleStyle(text, i, colorOf) {
        let end = i + 1;
        while (text[end] !== undefined && !STYLE_END_CHARS.includes(text[end])) {
            end++;
        }

        paint(colorOf, i, end - 1, "dollar");    // the dollar sign and the name
        return end - i;
    }

    // rule: a style variable: the $ and the style name behind it get the same color
    //   $style          the name ends at a space, a comma, a bracket, ...
    //   $(my style)     with spaces in the name: the name is in round brackets
    //   $1style         a part of a style (the number is part of the name)
    //   ${name=value}   a Dynamic Prompts variable, everything up to the } is colored
    function colorStyleVariable(text, i, colorOf) {
        if (text[i] !== "$") {
            return 0;
        }

        // $$ belongs to Dynamic Prompts (for example {2$$a|b}), there is no style name:
        // only the dollar sign is colored
        if (text[i + 1] === "$" || text[i - 1] === "$") {
            colorOf[i] = "dollar";
            return 1;
        }

        // ${name=value} or ${name} (a Dynamic Prompts variable)
        if (text[i + 1] === "{") {
            return colorDynamicVariable(text, i, colorOf);
        }

        // a part number behind the $ (the 1 in $1style or $1(my style)) belongs to the name
        let nameStart = i + 1;
        while (text[nameStart] !== undefined && "0123456789".includes(text[nameStart])) {
            nameStart++;
        }

        // $(my style) or $1(my style): the name is in round brackets
        if (text[nameStart] === "(") {
            return colorStyleInBrackets(text, i, nameStart, colorOf);
        }

        // $style: the name ends at a space, a comma, a bracket, ...
        return colorSimpleStyle(text, i, colorOf);
    }

    // rule: a Dynamic Prompts wrap command  %{ ... }  : everything up to the closing curly bracket
    // is colored. A % without a { behind it is normal text.
    function colorWrapCommand(text, i, colorOf) {
        if (text[i] !== "%" || text[i + 1] !== "{") {
            return 0;
        }

        const close = findClosingBrace(text, i + 1);
        if (close === -1) {
            return 0;    // no closing bracket: not colored
        }

        paint(colorOf, i, close, "percent");
        return close + 1 - i;
    }

    // rule: an empty comma. A comma is empty if the previous character (spaces are skipped)
    // is a comma too, for example the second comma in  a,, b  or  a, , b
    // The first comma of such a row is normal, only the following ones get the error color.
    function colorEmptyComma(text, i, colorOf) {
        if (text[i] !== ",") {
            return 0;
        }

        // go back over the spaces in front of this comma
        let back = i - 1;
        while (back >= 0 && text[back] === " ") {
            back--;
        }

        // the first character that is not a space is a comma: this comma is empty
        if (back >= 0 && text[back] === ",") {
            colorOf[i] = "error";
            return 1;
        }
        return 0;
    }

    // rule: the single character  |
    // A pipe is only valid inside curly brackets { }, for example {a|b}.
    // Outside of them it gets the error color (comments are handled by earlier rules,
    // so a pipe in a comment never gets here).
    function colorSingleChar(text, i, colorOf, waiting) {
        const colorName = SINGLE[text[i]];
        if (colorName === undefined) {
            return 0;
        }

        // is one of the brackets that are still open a curly bracket?
        const insideCurly = waiting.some(function (position) {
            return text[position] === "{";
        });

        colorOf[i] = insideCurly ? colorName : "error";
        return 1;
    }

    // rule: brackets
    // "waiting" is the list of opening brackets that still wait for their closing bracket
    // (it is a list of positions, the last one is the bracket that must be closed first)
    // "pairs" is filled with the positions of every bracket pair that fits together:
    // opening position -> closing position and closing position -> opening position
    function colorBracket(text, i, colorOf, waiting, pairs) {
        const ch = text[i];

        if (OPENING[ch] !== undefined) {
            // an opening bracket: remember its position and color it red for now
            // (it gets its real color when the closing bracket is found)
            waiting.push(i);
            colorOf[i] = "error";
            return 1;
        }

        if (CLOSING[ch] !== undefined) {
            // a closing bracket: does it fit to the last opening bracket that is waiting?
            const openPosition = waiting[waiting.length - 1];    // undefined if nothing is waiting
            const fits = openPosition !== undefined && text[openPosition] === CLOSING[ch];

            if (fits) {
                waiting.pop();    // this opening bracket is done
                const colorName = OPENING[text[openPosition]];
                colorOf[openPosition] = colorName;
                colorOf[i] = colorName;

                // remember the pair (for the highlight at the cursor)
                pairs.set(openPosition, i);
                pairs.set(i, openPosition);

                // < > : the text between the brackets gets the same color,
                // for example the whole <lora:name:0.8> (this replaces the colors inside)
                if (text[openPosition] === "<") {
                    paint(colorOf, openPosition, i, "angle");
                }
            } else {
                colorOf[i] = "error";    // this closing bracket has no partner
            }
            return 1;
        }

        return 0;
    }

    // returns a list with one color name for every character of the text
    // (null means: normal text, no color)
    // "pairs" (a Map) is filled with the bracket pairs, see colorBracket()
    function findColors(text, pairs) {
        const colorOf = new Array(text.length).fill(null);    // a list of the same length as the text, filled with null
        const keywords = getKeywords();
        const waiting = [];    // positions of opening brackets that wait for their closing bracket

        let i = 0;    // the position in the text
        while (i < text.length) {

            // try the rules one after the other, the first one that fits colors the characters
            let length = colorLineComment(text, i, colorOf);
            if (length === 0) length = colorBlockComment(text, i, colorOf);
            if (length === 0) length = colorWildcard(text, i, colorOf);
            if (length === 0) length = colorKeyword(text, i, colorOf, keywords);

            // a backslash in front means: normal text, for example \(
            // so the next rules are skipped
            const hasBackslash = text[i - 1] === "\\";
            if (length === 0 && !hasBackslash) length = colorWeight(text, i, colorOf);
            if (length === 0 && !hasBackslash) length = colorStyleVariable(text, i, colorOf);
            if (length === 0 && !hasBackslash) length = colorWrapCommand(text, i, colorOf);
            if (length === 0 && !hasBackslash) length = colorEmptyComma(text, i, colorOf);
            if (length === 0 && !hasBackslash) length = colorSingleChar(text, i, colorOf, waiting);
            if (length === 0 && !hasBackslash) length = colorBracket(text, i, colorOf, waiting, pairs);

            // go on behind the characters that were colored (if no rule fit: go one character on)
            if (length === 0) {
                i = i + 1;
            } else {
                i = i + length;
            }
        }

        return colorOf;
    }


    // ===============================================================
    // 5. Make the html
    // ===============================================================

    // finds the spaces that must be marked, and returns their positions (a Set).
    // A row of spaces is looked at as a whole:
    //   - at the end of a line (or of the text): all spaces of the row are marked
    //   - inside of a line: the first space is normal, the second and the following ones are marked
    //     (so a single space between two words is never marked)
    // A row of spaces where the cursor is (in it, or directly before or behind it) is skipped,
    // because there the user is just typing.
    // cursor = -1 means: no cursor (no focus), so all rows are checked.
    function findMarkedSpaces(text, cursor) {
        const marked = new Set();

        let k = 0;    // the position in the text
        while (k < text.length) {
            // not a space: go on
            if (text[k] !== " ") {
                k++;
                continue;
            }

            // "first" is the first space of the row, "end" is the position behind the last space
            const first = k;
            let end = k;
            while (end < text.length && text[end] === " ") {
                end++;
            }
            k = end;    // the next look starts behind the row

            // the cursor is at the same place: do not mark these spaces
            if (cursor >= first && cursor <= end) {
                continue;
            }

            // is the row at the end of a line (a line break or the end of the text comes next)?
            const atLineEnd = end === text.length || text[end] === "\n";

            // at a line end all spaces are marked, otherwise all but the first one
            let from = first + 1;
            if (atLineEnd) {
                from = first;
            }
            for (let position = from; position < end; position++) {
                marked.add(position);
            }
        }
        return marked;
    }

    // turns the text and its colors into html for the backdrop, for example:
    //     a <span class="pc-curly">{</span>b<span class="pc-curly">}</span>
    // chunkStarts: the positions where block 2, 3, 4, ... start (from the API), optional
    // marked: the positions of the two brackets that are highlighted, or null
    // cursor: the position of the cursor (-1 = none), the row of spaces at the cursor is not marked
    function makeHtml(text, colorOf, chunkStarts, marked, cursor) {
        // a Set is fast to look in, also for a long text with many blocks
        const starts = new Set(chunkStarts || []);
        const markedSet = new Set(marked || []);
        const trailing = findMarkedSpaces(text, cursor);
        let html = "";

        // Characters in a row with the same color share ONE <span>
        // (fewer elements = faster page)
        // "start" is the first character of the current group
        let start = 0;
        while (start < text.length) {
            const color = colorOf[start];

            // the first character of a block gets the line, and a highlighted bracket gets
            // its frame, so each of them is a group of its own
            const isBlockStart = starts.has(start);
            const isMarked = markedSet.has(start);
            const isAlone = isBlockStart || isMarked;

            // spaces at the end of a line are a group of their own (they get a background)
            const isTrailing = trailing.has(start);

            // find the last character of the group
            let end = start;
            while (!isAlone && end + 1 < text.length && colorOf[end + 1] === color
                   && trailing.has(end + 1) === isTrailing
                   && !starts.has(end + 1) && !markedSet.has(end + 1)) {
                end++;
            }

            const piece = escapeText(text.slice(start, end + 1));    // the text of the group

            // the css classes of the group (none = normal text)
            const classes = [];
            if (color) classes.push("pc-" + color);
            if (isBlockStart) classes.push("pc-chunk-start");
            if (isMarked) classes.push("pc-pair");
            if (isTrailing) classes.push("pc-trailing");

            if (classes.length > 0) {
                html += `<span class="${classes.join(" ")}">${piece}</span>`;
            } else {
                html += piece;
            }

            start = end + 1;    // the next group starts behind this one
        }

        // one extra space, so an empty last line has the same height as in the field
        return html + " ";
    }

    // the cursor is directly before or after a bracket that has a partner:
    // returns the positions of the two brackets, otherwise null
    // "cursor" is the position of the cursor, -1 = no highlight
    function findPairAtCursor(pairs, cursor) {
        if (cursor < 0) {
            return null;
        }

        // first the character before the cursor, then the one behind it
        const candidates = [cursor - 1, cursor];
        for (const position of candidates) {
            if (pairs.has(position)) {
                return [position, pairs.get(position)];
            }
        }
        return null;
    }

    // the steps together: text in, html out
    function buildHtml(text, chunkStarts, cursor) {
        const pairs = new Map();
        const colorOf = findColors(text, pairs);

        // the bracket pair is only highlighted if there is a valid highlight color
        let marked = null;
        if (getPairColor() !== "") {
            marked = findPairAtCursor(pairs, cursor);
        }
        return makeHtml(text, colorOf, chunkStarts, marked, cursor);
    }


    // ===============================================================
    // 6. The backdrop behind a prompt field
    // ===============================================================

    // All prompt fields that already have a backdrop. Every entry has these values:
    //   textarea      the real prompt field
    //   backdrop      the element behind it
    //   lastText      the text that the backdrop shows right now
    //   lastKeywords  the keywords that were used for it
    //   lastChunkColor the line color and block size that were used for it
    //   lastCursor    the cursor position that was used for it (-1 = no highlight)
    //   chunkStarts   positions where block 2, 3, 4, ... of 75 tokens start (from the server)
    //   chunkTimer    the timer that waits before the server is asked
    //   waiting       true if an update is already planned
    const fields = [];

    // puts the backdrop exactly behind the field (place, size, font)
    // This is the slow part (the browser must calculate the layout), so it only runs
    // when the field is created, when it gets another size, or when it gets the focus.
    function updateLook(field) {
        const textarea = field.textarea;
        const backdrop = field.backdrop;
        const style = getComputedStyle(textarea);    // the styles that the browser really uses for the field

        // same place and size as the inside of the field (without border and scrollbar)
        backdrop.style.left = (textarea.offsetLeft + textarea.clientLeft) + "px";
        backdrop.style.top = (textarea.offsetTop + textarea.clientTop) + "px";
        backdrop.style.width = textarea.clientWidth + "px";
        backdrop.style.height = textarea.clientHeight + "px";

        // same font and spacing as the field
        backdrop.style.color = style.color;
        for (const name of COPIED_STYLES) {
            backdrop.style[name] = style[name];
        }
    }

    // scrolls the backdrop like the field
    function syncScroll(field) {
        field.backdrop.scrollTop = field.textarea.scrollTop;
        field.backdrop.scrollLeft = field.textarea.scrollLeft;
    }

    // builds the backdrop again from the text of the field and the known block starts
    function redraw(field) {
        field.backdrop.innerHTML = buildHtml(field.textarea.value, field.chunkStarts, field.lastCursor);
        syncScroll(field);
    }

    // asks the server where the blocks of 75 tokens start (a little later, when typing has stopped)
    function requestChunks(field) {
        clearTimeout(field.chunkTimer);

        // blocks are switched off: forget the old ones
        if (getChunkLineColor() === "") {
            field.chunkStarts = [];
            return;
        }

        field.chunkTimer = setTimeout(async function () {
            const sentText = field.textarea.value;
            try {
                const response = await fetch("/prompt_colors/chunks", {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({ text: sentText, size: getChunkSize() }),
                });
                const data = await response.json();

                // use the answer only if the text is still the same
                if (field.textarea.value === sentText) {
                    field.chunkStarts = data.starts || [];
                    redraw(field);
                }
            } catch (error) {
                // no server answer: the blocks are just not shown
            }
        }, CHUNK_DELAY_MS);
    }

    // shows the current text of the field in the backdrop
    // (only if the text, the keywords or the block setting changed, otherwise nothing is built again)
    function updateText(field) {
        const text = field.textarea.value;
        const keywords = getKeywordSetting();
        const chunkColor = getChunkKey();
        const cursor = getCursorPosition(field);

        if (text !== field.lastText || keywords !== field.lastKeywords || chunkColor !== field.lastChunkColor || cursor !== field.lastCursor) {
            const blocksChanged = text !== field.lastText || chunkColor !== field.lastChunkColor;
            field.lastText = text;
            field.lastKeywords = keywords;
            field.lastChunkColor = chunkColor;
            field.lastCursor = cursor;

            if (chunkColor === "") {
                field.chunkStarts = [];
            }
            redraw(field);

            if (blocksChanged) {
                requestChunks(field);
            }
        }
        syncScroll(field);
    }

    // does updateText() soon, but only ONCE per screen update
    // (typing fast, paste and autocomplete can send many events, one update is enough)
    function scheduleText(field) {
        if (field.waiting) {
            return;    // an update is already planned
        }
        field.waiting = true;

        // requestAnimationFrame: the browser runs the function right before it draws the next picture
        requestAnimationFrame(function () {
            field.waiting = false;
            updateText(field);
        });
    }

    // adds a backdrop to one prompt field
    function attach(textarea) {
        textarea.classList.add("pc-field");

        // the backdrop is placed relative to the parent element of the field
        const parent = textarea.parentElement;
        if (getComputedStyle(parent).position === "static") {
            parent.style.position = "relative";
        }

        // create the backdrop and put it in front of the field in the page
        const backdrop = document.createElement("div");
        backdrop.className = "pc-backdrop";
        parent.insertBefore(backdrop, textarea);

        // remember everything that belongs to this field
        const field = { textarea: textarea, backdrop: backdrop, lastText: null, lastKeywords: null, lastChunkColor: null, lastCursor: -1, waiting: false, chunkStarts: [], chunkTimer: null };
        fields.push(field);

        // when typing: show the new text
        textarea.addEventListener("input", function () {
            scheduleText(field);
        });

        // when scrolling: scroll the backdrop too
        textarea.addEventListener("scroll", function () {
            syncScroll(field);
        });

        // when the cursor moves (arrow keys, mouse click) or the focus is lost:
        // show the bracket pair at the cursor
        for (const eventName of ["keyup", "mouseup", "blur"]) {
            textarea.addEventListener(eventName, function () {
                scheduleText(field);
            });
        }

        // when the field gets the focus: make sure the backdrop is in the right place
        textarea.addEventListener("focus", function () {
            updateLook(field);
            scheduleText(field);
        });

        // when the field (or the box around it) gets another size, the backdrop must follow
        const resizeObserver = new ResizeObserver(function () {
            updateLook(field);
        });
        resizeObserver.observe(textarea);
        resizeObserver.observe(parent);

        // the popup with the tag info when the mouse rests on a word
        attachHover(field);

        // first time: place the backdrop and show the text
        updateLook(field);
        updateText(field);
    }


    // ===============================================================
    // 7. The timer
    // ===============================================================

    // the time between two checks, in milliseconds, from the settings
    // -1 means: the timer is off (the setting is empty, not a number or negative)
    // 0 is possible too (it means as fast as allowed, see below)
    function getTimerMs() {
        const ms = getNumberOrOff("timer");
        if (ms < 0) {
            return -1;
        }
        return Math.max(ms, 50);    // faster than every 50 ms makes no sense
    }

    // The timer checks all fields. It is only for text that a program changed without
    // an "input" event (paste, autocomplete). It only compares texts, which is fast.
    function checkFields() {
        if (getTimerMs() >= 0) {
            for (const field of fields) {
                const textChanged = field.textarea.value !== field.lastText;
                const keywordsChanged = getKeywordSetting() !== field.lastKeywords;
                const chunkColorChanged = getChunkKey() !== field.lastChunkColor;
                const cursorChanged = getCursorPosition(field) !== field.lastCursor;
                if (textChanged || keywordsChanged || chunkColorChanged || cursorChanged) {
                    scheduleText(field);
                }
            }
        }

        // check again later
        // (as long as the settings are not loaded yet we look every second; when they are loaded and
        //  the timer is off, the settings are never read again, so the timer stops for good)
        let wait = getTimerMs();
        if (wait < 0) {
            if (getSettings() !== null) {
                return;
            }
            wait = 1000;
        }
        setTimeout(checkFields, wait);
    }


    // ===============================================================
    // 8. The color fields on the settings page
    // ===============================================================

    // which text color can be read on this background: "black" or "white"
    // "rgb" is the background color as the browser writes it, for example "rgb(220, 220, 170)"
    function textColorFor(rgb) {
        // cut the text into the 3 numbers
        const parts = rgb.replace("rgba(", "").replace("rgb(", "").replace(")", "").split(",");
        const red = Number(parts[0]);
        const green = Number(parts[1]);
        const blue = Number(parts[2]);

        // how bright is the color? 0 = black ... 255 = white
        const brightness = (red * 299 + green * 587 + blue * 114) / 1000;

        // bright color: black text, dark color: white text
        if (brightness > 140) {
            return "black";
        }
        return "white";
    }

    // colors one field of the settings page with the color that is written in it
    function paintSettingField(name) {
        const field = getRoot().querySelector(`#setting_prompt_colors_${name} input, #setting_prompt_colors_${name} textarea`);
        if (!field) {
            return;    // the settings page is not there
        }

        // paint again whenever something is typed into the field (this is added only once)
        if (!field.dataset.promptColorsPaint) {
            field.dataset.promptColorsPaint = "1";
            field.addEventListener("input", function () {
                paintSettingField(name);
            });
        }

        const value = field.value.trim();

        // is the text a valid color, for example #ff8800 ?
        if (value !== "" && CSS.supports("color", value)) {
            field.style.backgroundColor = value;
            // the browser tells us the real color of the field as "rgb(220, 220, 170)"
            field.style.color = textColorFor(getComputedStyle(field).backgroundColor);
        } else {
            // not a color: the field looks normal
            field.style.backgroundColor = "";
            field.style.color = "";
        }
    }


    // ===============================================================
    // 8c. Hover popup: tag info from the tag file of this extension
    // ===============================================================
    // When the mouse rests on a word in a prompt field, the server (scripts/prompt_colors_tags.py)
    // looks it up in the tag file of this extension. If it is found,
    // a small popup shows the source, the tag, the category, the number of posts and the aliases.
    //
    // WHY IS THERE JAVASCRIPT AT ALL?
    //   Only the browser knows where the mouse is, which character is under it, and it is the only one
    //   that can show a popup. Everything else (finding the word, the tag file, the text of the popup)
    //   is done in Python, because it is simpler there.

    // set to true when the server says that there is no tag file (then the popup is off until the page is loaded again)
    // (so the browser does not send a request for every hover when the answer is always "off")
    let tipOff = false;

    // the popup (one for the whole page, it is created the first time)
    // (one element is enough, because only one popup is shown at a time)
    let tipElement = null;

    // counts the hover requests, so an old answer can be ignored when the mouse moved on
    // (the server needs some time to answer. If the mouse is on another word by then, the old answer
    //  would show the popup of the wrong word.)
    let tipRequestId = 0;


    // ---------------------------------------------------------------
    // the delay
    // ---------------------------------------------------------------

    // how long the mouse must rest on a word before the popup appears, in milliseconds
    // (from the setting "Tag word popup delay", which is in milliseconds too, so it is used as it is)
    // -1 means the popup is off (the field is empty, not a number or negative); 0 shows it at once
    // (without a delay a popup would flash up on every word while the mouse only moves over the field)
    function getHoverDelayMs() {
        if (tipOff) {
            return -1;    // the server has no tag file: the popup stays off
        }

        return getNumberOrOff("tag_delay");
    }


    // ---------------------------------------------------------------
    // the list of TagComplete
    // ---------------------------------------------------------------

    // is the suggestion list of the extension TagComplete open (in one of the prompt fields)?
    // (WHY? While the user is choosing a suggestion, a second popup under the mouse would only be in the way.
    //  The list is covered by our popup, because our popup is above it (z-index), and both show a tag.)
    // TagComplete shows its list by setting "display: flex" on an element with the class "autocompleteParent"
    // and hides it with "display: none", so this is looked at here.
    function isTagCompleteListOpen() {
        const lists = getRoot().querySelectorAll(".autocompleteParent");

        for (const list of lists) {
            if (list.style.display === "flex") {
                return true;
            }
        }
        return false;
    }


    // ---------------------------------------------------------------
    // find the text position under the mouse
    // ---------------------------------------------------------------
    // The backdrop has the same text and layout as the field. The browser can tell us the character at a
    // point only for an element that the mouse can hit, so for a moment the backdrop is hit-able.
    // (WHY the backdrop? The real field is a textarea. A textarea has no way to ask which character is
    //  at a point. The backdrop is made of normal elements, so the browser can answer there.)

    // asks the browser for the text piece and the place in it at the point (x, y)
    // gives {node, offset} or null
    // (the two functions do the same, but the first one is the standard and the second one is the older
    //  name that Chrome still uses, so both are tried)
    function getCaretAtPoint(x, y) {
        if (document.caretPositionFromPoint) {
            const caret = document.caretPositionFromPoint(x, y);
            if (!caret) {
                return null;
            }
            return { node: caret.offsetNode, offset: caret.offset };
        }

        if (document.caretRangeFromPoint) {
            const range = document.caretRangeFromPoint(x, y);
            if (!range) {
                return null;
            }
            return { node: range.startContainer, offset: range.startOffset };
        }

        return null;
    }

    // the length of all text pieces of the backdrop in front of "node"
    // (the backdrop is cut into many pieces (one for every color), but Python needs the position in
    //  the WHOLE text, so the lengths of all pieces in front are added up)
    function getLengthBefore(backdrop, node) {
        let length = 0;
        const walker = document.createTreeWalker(backdrop, NodeFilter.SHOW_TEXT);

        while (walker.nextNode()) {
            if (walker.currentNode === node) {
                return length;
            }
            length += walker.currentNode.textContent.length;
        }
        return length;
    }

    // finds the text piece of the backdrop that holds the character at "position" of the text
    // gives {node, offset} or null
    // (this is the opposite of getLengthBefore: from a position in the whole text back to one piece)
    function locateChar(backdrop, position) {
        if (position < 0) {
            return null;
        }

        let rest = position;
        const walker = document.createTreeWalker(backdrop, NodeFilter.SHOW_TEXT);

        while (walker.nextNode()) {
            const length = walker.currentNode.textContent.length;
            if (rest < length) {
                return { node: walker.currentNode, offset: rest };
            }
            rest -= length;
        }
        return null;
    }

    // is the mouse at (x, y) really on the character at "position"?
    // (WHY? The browser answers with the nearest place for a cursor, also when the mouse is far away,
    //  for example behind the end of a line. Without this check the popup would show for empty space.)
    function isMouseOnChar(backdrop, position, x, y) {
        const found = locateChar(backdrop, position);
        if (found === null) {
            return false;
        }

        // a range around the one character gives us the rectangle that the character takes on the screen
        const range = document.createRange();
        range.setStart(found.node, found.offset);
        range.setEnd(found.node, found.offset + 1);

        // a character can have more than one rectangle (for example at a line break)
        for (const rect of range.getClientRects()) {
            const insideX = x >= rect.left && x <= rect.right;
            const insideY = y >= rect.top && y <= rect.bottom;
            if (insideX && insideY) {
                return true;
            }
        }
        return false;
    }

    // asks the browser for the caret at the point, with the backdrop hit-able for this one call
    // (normally the backdrop has "pointer-events: none", so that the mouse goes through to the field
    //  and typing and clicking work as usual. The two lines are changed back right after the question,
    //  and the browser does not draw anything in between, so the user does not notice it.)
    function getCaretOfBackdrop(field, x, y) {
        field.backdrop.style.pointerEvents = "auto";
        field.textarea.style.pointerEvents = "none";

        const caret = getCaretAtPoint(x, y);

        field.backdrop.style.pointerEvents = "";
        field.textarea.style.pointerEvents = "";
        return caret;
    }

    // the position in the text under the mouse, or -1 if the mouse is not on a character
    function getTextPositionAt(field, x, y) {
        const caret = getCaretOfBackdrop(field, x, y);
        if (caret === null) {
            return -1;
        }

        // only text of the backdrop counts (the answer can also be some other element of the page)
        if (caret.node.nodeType !== Node.TEXT_NODE || !field.backdrop.contains(caret.node)) {
            return -1;
        }

        // the position in the whole text = the length of all text pieces before this one + the offset in it
        const position = getLengthBefore(field.backdrop, caret.node) + caret.offset;

        // the browser gives the nearest caret place, so check that the mouse is really on this character
        // (the caret can be before or behind the character, so both are tried)
        if (isMouseOnChar(field.backdrop, position, x, y)) {
            return position;
        }
        if (isMouseOnChar(field.backdrop, position - 1, x, y)) {
            return position - 1;
        }
        return -1;
    }


    // ---------------------------------------------------------------
    // the popup
    // ---------------------------------------------------------------

    // adds one line to the popup
    // (textContent and not innerHTML: the text comes from a tag file, and if a tag contained < or &
    //  the browser would take it as html code and show something wrong, or even run it)
    function addTipLine(className, text) {
        const line = document.createElement("div");
        line.className = className;
        line.textContent = text;
        tipElement.appendChild(line);
    }

    // creates the popup element (only the first time)
    // (it is created when it is needed, so a user who never hovers a word has nothing extra in the page)
    function createTip() {
        if (tipElement !== null) {
            return;
        }
        tipElement = document.createElement("div");
        tipElement.className = "pc-tip";
        document.body.appendChild(tipElement);
    }

    // writes the lines of the answer into the popup (every line is [css class, text])
    // (the lines come ready from the server, so there are no rules about the text here)
    function fillTip(lines) {
        tipElement.textContent = "";    // remove the old content

        for (const line of lines) {
            addTipLine(line[0], line[1]);
        }
    }

    // puts the popup near the mouse, so that it stays inside of the window
    // (a popup that is cut off at the edge of the window cannot be read)
    function placeTip(x, y) {
        const width = tipElement.offsetWidth;
        const height = tipElement.offsetHeight;
        let left = x + 14;    // a little right and below of the mouse, so the mouse does not hide the text
        let top = y + 18;

        if (left + width > window.innerWidth - 8) {
            left = Math.max(8, window.innerWidth - width - 8);
        }
        if (top + height > window.innerHeight - 8) {
            top = Math.max(8, y - height - 10);    // not enough room below: show it above the mouse
        }

        tipElement.style.left = left + "px";
        tipElement.style.top = top + "px";
    }

    // fills the popup with the lines of the answer and shows it near the mouse
    function showTip(lines, x, y) {
        createTip();
        fillTip(lines);

        // it must be shown first: a hidden element has no size, and the size is needed to place it
        tipElement.style.display = "block";
        placeTip(x, y);
    }

    // hides the popup (and forgets the request that is still running)
    // (the request is forgotten by counting up the number, so its answer is seen as old, see lookUpHover)
    function hideTip() {
        tipRequestId++;
        if (tipElement !== null) {
            tipElement.style.display = "none";
        }
    }


    // ---------------------------------------------------------------
    // ask the server
    // ---------------------------------------------------------------

    // asks the server about the character at "position" of the text
    // gives the answer, or null if the server did not answer
    // (the server finds the word at the position and looks it up, see scripts/prompt_colors_tags.py)
    async function askServer(text, position) {
        // the whole text is sent, because the server needs it to find the start and the end of the tag
        try {
            const response = await fetch("/prompt_colors/tag", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ text: text, position: position }),
            });
            return await response.json();
        } catch (error) {
            // a missing answer must never disturb the user while writing a prompt: just no popup
            return null;
        }
    }

    // the mouse rested at (x, y): look up the word there and show the popup
    async function lookUpHover(field, x, y) {
        const position = getTextPositionAt(field, x, y);
        if (position < 0) {
            return;    // the mouse is not on a character: nothing to ask
        }

        // every request gets a number. hideTip() counts the number up, so after that the number of an
        // old request is not the current one any more
        const requestId = ++tipRequestId;
        const answer = await askServer(field.textarea.value, position);

        // the mouse moved on while we waited: this answer is old
        if (requestId !== tipRequestId) {
            return;
        }
        if (answer === null) {
            return;
        }

        // the server has no tag file: no more questions
        if (answer.off) {
            tipOff = true;
            return;
        }

        if (!answer.show) {
            return;
        }

        // the list of TagComplete was opened while we waited: no popup
        if (isTagCompleteListOpen()) {
            return;
        }
        showTip(answer.lines, x, y);
    }


    // ---------------------------------------------------------------
    // the mouse events
    // ---------------------------------------------------------------
    // Every field remembers where the mouse was last (field.hoverX, field.hoverY)
    // and its timer (field.hoverTimer).
    // (they are stored at the field and not in variables of this file, because there are six prompt
    //  fields and each one needs its own mouse position and timer)

    // the mouse moves over a prompt field
    function onHoverMove(field, event) {
        // the popup is off (delay -1, empty or invalid in the settings)
        const delay = getHoverDelayMs();
        if (delay < 0) {
            return;
        }

        // the list of TagComplete is open: no popup (and a popup that waits for its time does not come)
        if (isTagCompleteListOpen()) {
            onHoverStop(field);
            return;
        }

        // a small move (less than 4 px) is the same place: the popup stays
        // (a hand is never completely still, so without this the popup would go away at every tremble)
        const movedX = Math.abs(event.clientX - field.hoverX);
        const movedY = Math.abs(event.clientY - field.hoverY);
        if (movedX < 4 && movedY < 4) {
            return;
        }
        field.hoverX = event.clientX;
        field.hoverY = event.clientY;

        // the mouse moved: the old popup is wrong now, and the waiting time starts again
        hideTip();
        clearTimeout(field.hoverTimer);
        field.hoverTimer = setTimeout(function () {
            lookUpHover(field, field.hoverX, field.hoverY);
        }, delay);
    }

    // the popup goes away: the mouse left, a key was pressed, the field was scrolled or clicked
    // (in all these cases the popup would be on the wrong place or in the way)
    function onHoverStop(field) {
        clearTimeout(field.hoverTimer);
        hideTip();
    }

    // middle click on a word: open the search page of the tag (danbooru or e621) in a new tab
    // (the server knows the tag and the site, it sends the ready address in answer.url,
    //  it is empty for other sources, and then nothing happens)
    async function onMiddleClick(field, event) {
        if (tipOff) {
            return;    // the server has no tag file
        }
        const position = getTextPositionAt(field, event.clientX, event.clientY);
        if (position < 0) {
            return;
        }
        const answer = await askServer(field.textarea.value, position);
        if (answer === null || !answer.url) {
            return;
        }
        // noopener: the new page gets no access to the WebUI page
        window.open(answer.url, "_blank", "noopener");
    }

    // adds the hover events to one prompt field
    function attachHover(field) {
        // middle click opens the page ("auxclick" is the click of the non-main buttons, button 1 = middle)
        field.textarea.addEventListener("auxclick", function (event) {
            if (event.button !== 1) {
                return;
            }
            event.preventDefault();
            onMiddleClick(field, event);
        });

        // no autoscroll circle of the browser on a middle click
        field.textarea.addEventListener("mousedown", function (event) {
            if (event.button === 1) {
                event.preventDefault();
            }
        });

        field.hoverX = 0;
        field.hoverY = 0;
        field.hoverTimer = null;

        field.textarea.addEventListener("mousemove", function (event) {
            onHoverMove(field, event);
        });

        for (const eventName of ["mouseleave", "keydown", "wheel", "scroll", "mousedown"]) {
            field.textarea.addEventListener(eventName, function () {
                onHoverStop(field);
            });
        }
    }


    // ===============================================================
    // 9. Start
    // ===============================================================

    // ===============================================================
    // 8b. Autocomplete list after "<": all "lora ..." entries first
    // ===============================================================
    // The extension TagComplete (a different extension, not changed) builds the list with the global
    // function addResultsToList(textArea, results, tagword, resetList). We wrap this function: when the
    // typed word starts with "<", the list "results" is sorted first (all entries whose meta text starts
    // with "lora" go to the top, the rest keeps its order), then the original function runs as usual.
    // The wrap is done only once, as soon as TagComplete is loaded.
    let tagCompleteWrapped = false;

    function isLoraEntry(result) {
        const meta = String((result && result.meta) || "").toLowerCase();
        return meta.startsWith("lora") ? 0 : 1;
    }

    function wrapTagComplete() {
        if (tagCompleteWrapped || typeof window.addResultsToList !== "function") {
            return;    // done already, or TagComplete is not loaded (yet)
        }
        tagCompleteWrapped = true;

        const original = window.addResultsToList;
        window.addResultsToList = function (textArea, list, word, resetList) {
            if (resetList && typeof word === "string" && word.startsWith("<") && Array.isArray(list)) {
                list.sort((a, b) => isLoraEntry(a) - isLoraEntry(b));    // stable: the order inside the groups stays
            }
            return original.apply(this, arguments);
        };
    }

    // ids of the prompt fields that already have a backdrop
    const doneIds = [];

    // runs shortly after the page changed (fields can appear later, for example the settings page)
    function onUpdate() {
        wrapTagComplete();

        // color the fields of the settings page (only if this page exists)
        if (getRoot().querySelector("#column_settings_prompt_colors")) {
            for (const name of PAINTED_SETTINGS) {
                paintSettingField(name);
            }
        }

        // add a backdrop to the prompt fields that have none yet
        for (const id of FIELD_IDS) {
            if (doneIds.includes(id)) {
                continue;    // this field is done, no search needed
            }

            const textarea = getRoot().querySelector(`#${id} textarea`);
            if (textarea) {
                attach(textarea);
                doneIds.push(id);
            }
        }
    }

    // 1. write the colors into the page
    applyColors();

    // 2. the settings may be loaded a little later: write the colors as soon as they are there
    //    (applyColors does it only once)
    onOptionsChanged(applyColors);

    // 3. look for the prompt fields now and after every change of the page
    //    (onAfterUiUpdate runs 250 ms after the changes, not at every single change)
    onAfterUiUpdate(onUpdate);

    // 4. when the cursor moves in a prompt field (also with the arrow keys held down):
    //    show the bracket pair at the cursor
    document.addEventListener("selectionchange", function () {
        for (const field of fields) {
            if (document.activeElement === field.textarea) {
                scheduleText(field);
            }
        }
    });

    // 5. start the timer
    checkFields();
})();
