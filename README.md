# SD Forge Prompt Colors Neo Extension for Forge-Neo

![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)
![Python](https://img.shields.io/badge/python-3.10+-blue.svg)
![Gradio](https://img.shields.io/badge/Gradio-supported-orange.svg)

**sd-forge-prompt-colors-neo** is a seamless extension for [sd-webui-forge-neo](https://github.com/Haoming02/sd-webui-forge-classic)

Prettier prompts with colorful tags. Brackets, keywords, weights, wildcards, comments and more are colored in the prompt boxes (txt2img, img2img and the hires prompts, positive and negative). All colors can be changed in the settings. When the mouse rests on a word, a popup shows the tag info (source, category, number of posts, aliases) from the tag file of TagComplete.

It supports:

  sd-webui-forge-neo from Haoming02: <https://github.com/Haoming02/sd-webui-forge-classic>
  
  sd-dynamic-prompts-neo from abzaloff: <https://github.com/abzaloff/sd-dynamic-prompts>
  
  sd-webui-tagcomplete-neo from eduardoabreu81: <https://github.com/eduardoabreu81/sd-webui-tagcomplete-neo>

## Colors and functions

All colors are set in **Settings -> Extensions -> Prompt Colors**. Every color field is painted with the color that is written in it. An empty or invalid color switches that color (or function) off. The default colors are the ones of the Visual Studio Code theme "Dark+".

| What | Example | Setting | Default |
| --- | --- | --- | --- |
| Keywords (the list is editable, separated by commas) | `BREAK` `AND` `ADDCOMM` `ADDBASE` `ADDCOL` `ADDROW` `score_9` ... | Keywords color | `#dcdcaa` |
| Curly brackets | `{ }` | curly brackets color | `#ffd700` |
| Round brackets | `( )` | round brackets color | `#da70d6` |
| Square brackets | `[ ]` | square brackets color | `#179fff` |
| Angle brackets, the text between them has the same color | `<lora:name:0.8>` | angle brackets color | `#4ec9b0` |
| Pipe inside curly brackets | `{a\|b}` | pipe color | `#c586c0` |
| Style variables, the `$` and the name | `$style` `$1style` `$(my style)` `${name=value}` | Dollar color | `#9cdcfe` |
| Dynamic Prompts wrap command, up to the closing `}` | `%{ ... }` | percent color | `#569cd6` |
| Weights, a colon with a number | `:1.2` | weight color | `#da70d6` |
| Comments until the end of the line, or over several lines | `# ...` `// ...` `/* ... */` | comments color | `#6a9955` |
| Wildcards, from the first `__` to the next `__` | `__name__` | wildcard color | `#ce9178` |
| Errors (see below) | | bracket unbalanced color | `#ff1212` |
| Start of a block of 75 tokens | a line over the text | Chunk block line color | `#ff9900` |
| Bracket pair at the cursor | a frame | Bracket pair highlight color | `#ffffff` |

A backslash in front of a character (for example `\(`) means normal text, it is not colored.

### Errors (bracket unbalanced color)

The "bracket unbalanced color" is used for several mistakes:

- a bracket that has no partner (an opening bracket without a closing one, or the other way round, or a wrong type like `(a]`)
- a pipe `|` outside of curly brackets
- several commas in a row (empty commas): a comma that has only spaces between it and the comma before it, like `,,` or `, ,`. The first comma stays normal, only the following ones are colored (`a,, b` -> the second comma, `a , , , b` -> the last two). A line break between the commas does not count.
- extra spaces: they get the color as **background**.
  - Several spaces in a row inside a line (like `a   b`): the first space stays normal, the second and the following ones are marked. A single space between two words is never marked.
  - Spaces at the end of a line (also at the end of the whole text): all of them are marked.
  - A row of spaces where the cursor is (in it, or directly before or behind it) is not marked, because you are probably still typing there. When the cursor leaves, they are marked.

### Bracket pair highlight

When the cursor is directly before or after a bracket `{}` `[]` `()` `<>`, this bracket and its partner get a frame. Nested brackets work: the pair of the bracket next to the cursor is shown. Brackets without a partner are not highlighted. Set the color in "Bracket pair highlight color" (empty or invalid = off).

### Blocks of 75 tokens

A horizontal line is shown over the text line where a new block of 75 tokens starts (the size of a CLIP block). The tokens are counted by the server, see `scripts/prompt_colors_chunks.py`, with the tokenizer of the loaded model. The block size can be changed in "Chunk block token count" (0=off). "Chunk block line color" empty or invalid = off.

### Tag word popup

When the mouse rests on a word in a prompt box, a small popup shows what the tag file says about it:

- the **source** in the first line: `danbooru`, `e621` or `derpibooru`
- the **tag** (with `_`), for example `long_hair`
- the **category** and the **number of posts**, for example `general  ·  6,657,377 posts`
- a hint if the word is an **alias** of the shown tag (for example `boobs` is an alias of `breasts`)
- the first aliases of the tag

While the tag file is still being read (about a second, at the first look up), the popup says `Loading tag list` on a word. If there is no file to read at all (TagComplete is not installed, "None" is chosen, the file is missing), there is no popup.

The popup is shown only if a tag or an alias is found. On any other word, on a comma, a space or outside of the text there is no popup.

How it works:

- The extension **sd-webui-tagcomplete-neo** is needed. The popup uses the tag file that is chosen there ("Tag filename"), no other file is read. The file is read **once**, at the first look up after the start of the WebUI. A changed choice in TagComplete is used after the WebUI is restarted.
- If TagComplete is not installed, or no valid tag file is chosen ("None", or the file does not exist), the popup is switched off until the WebUI is restarted. A message in the console tells why. The settings are not changed.
- The word is found like this: first the whole tag between two commas or brackets (`long hair`), then groups of 2 to 6 words around the mouse, the longest first, then only the one word under the mouse. So a tag is also found in a sentence or in tags without commas: in `a girl with huge breasts` the mouse on `huge` or `breasts` finds `huge_breasts`. The end of a sentence is handled like a comma: a `.` `!` or `?` with a space or the end of the text behind it ends the part that is looked up, so `a girl on the beach. she smiles!` is looked up sentence by sentence. A `.` `!` `?` `:` `;` inside of a tag does not cut it (`love_live!`, `d.va`, `1:1`, `:d`). Punctuation at the ends is ignored (`cliffs.` finds `cliffs`), a weight like `:1.2` is ignored, and `_` and spaces are the same. A bracket with a backslash in front of it (`name \(series\)`) is part of the tag.
- Symbol tags made of signs like `>_<`, `;)`, `:<`, `|_|` or `>:)` are found too, although the signs `( ) [ ] { } | < >` normally cut a tag. About 300 tags are like this. They are looked for first around the mouse, and they must have a comma, a space, a line break or the border of the text on both sides. A backslash in front of a bracket (`;\)`) works too.
- It works with all `.csv` files in the `tags` folder of TagComplete:
  - `danbooru*.csv`, `e621*.csv` and the merged files: source and category names as described above.
  - `derpibooru.csv`: the source is `derpibooru`. The category names are made from what the tags of each number are (5 = rating, 7 = character, 3 = species, 4 = oc, 8 = origin, 1 and 11 = series, 6 = body type, 9 = error), they are not from derpibooru itself.
  - `EnglishDictionary.csv`: the source is `english dictionary`, the category is `word`, and the number is how often the word is used (`uses`, not `posts`). The aliases are spelling mistakes of the word.
  - A file with a text instead of a number in the third column (like `extra-quality-tags.csv`, where it is `Quality tag`): the text is shown instead of the number.
- While the suggestion list of TagComplete is open, the popup is not shown (so it does not cover the list).
- Short words can match an alias by chance (for example `is` is an alias of `rock` in the tag files), the popup then says that the word is an alias.
- The **source** comes only from the chosen file: in a merged file (`danbooru_e621_merged...`) from the category number (up to 5 is danbooru, 6 and more is e621, the same as TagComplete does it), in other files from the name of the file. The category names fit to the numbers of the file (a merged file uses the danbooru numbers 0-5 and the e621 numbers + 7).
- **Double click** on a tag word opens the page of the tag in a new tab. The site is the source of the tag: the wiki page on `danbooru` (`https://danbooru.donmai.us/wiki_pages/<tag>`) or `e621` (`https://e621.net/wiki_pages/<tag>`), the search on `derpibooru` (`https://derpibooru.org/search?q=<tag>`). The tag is written like in the tag file (`long_hair`). For other sources (like the English dictionary) nothing happens. While the tag file is still loading there is no page yet.
- The search is done by the server (`scripts/prompt_colors_tags.py`, API `POST /prompt_colors/tag`). The browser only sends the text and the position of the mouse and shows the lines it gets back.

The setting is in **Settings -> Extensions -> Prompt Colors**:

- **Tag word popup delay in ms**: how long the mouse must rest on a word before the popup appears. Default 500. `0` shows it at once. `-1`, an empty field or a text switches the popup off.

### Autocomplete order after `<`

If the extension TagComplete is installed: after typing `<` all LoRA entries are listed first in the suggestion list.

### Other settings

- **Keywords**: the words that get the keyword color, separated by commas.
- **Color response delay in ms**: how often the prompt boxes are checked for text that a program changed (paste, autocomplete). -1=off, default 500. Typing is always shown immediately.
- **Tag word popup delay in ms**: see "Tag word popup" above.

All settings of this extension are read **once**, when the page is loaded. A changed value is used after the page is loaded again (F5), "Apply settings" alone is not enough.
