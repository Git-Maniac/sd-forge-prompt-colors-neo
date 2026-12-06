# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.0.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Added
- Tag word popup: when the mouse rests on a word in a prompt box, a popup shows the source (danbooru or e621), the tag, the category, the number of posts and the aliases. A word that is an alias of a tag is found too.
- The popup uses its own tag files in the `tags` folder of this extension (no other extension is needed): the merged danbooru and e621 file (default), the danbooru file or the e621 file. Setting "Tag word reference file" (right of the delay field) chooses one, its list shows the `.csv` files that are in the `tags` folder. The file is read once, at the first look up, so a changed choice needs a restart of the WebUI. If the file is missing, the popup is switched off until the WebUI is restarted.
- The popup also finds a tag in a sentence or in tags without commas: after the whole tag between two commas it tries groups of 2 to 6 words around the mouse (the longest first), then the single word. The end of a sentence (a `.` `!` or `?` with a space or the end of the text behind it) is handled like a comma, so sentences are looked up one by one, while tags like `love_live!`, `d.va`, `1:1` and `:d` stay whole. Punctuation at the ends of a word is ignored (`cliffs.` finds `cliffs`).
- Symbol tags like `>_<`, `;)`, `:<`, `|_|` and `>:)` (about 300 tags with a bracket, `|`, `<` or `>` that is not the normal `name_(series)` kind) are found around the mouse before the text is cut at these signs.
- The popup is not shown while the suggestion list of TagComplete is open, so the two do not cover each other.
- The word search and the text of the popup are made by the server (`scripts/prompt_colors_tags.py`, API `POST /prompt_colors/tag`), the browser only sends the text and the position of the mouse and shows the lines it gets back.
- Setting "Tag word popup delay in ms" (default 500, 0 = at once, -1 or empty = off).
- While the tag file is still being read (about a second, it is done in the background at the first look up), the popup shows "Loading tag list" on a word. If there is no file to read (the file is missing), no popup is shown at all.
- Middle click on a tag word opens the page of the tag in a new tab: the wiki page on danbooru or e621, The site is the source of the tag (see the popup).
- Hint text on the settings page: wildcards need the extension `sd-dynamic-prompts-neo`.

### Changed
- All settings of this extension are read only once, when the page is loaded. A changed value is used after the page is loaded again (F5).
- Setting "Response delay in ms" is renamed to "Color response delay in ms". Its default is 500, 0 is possible now (as fast as allowed, 50 ms), -1 switches it off. An empty, invalid or negative value switches a function off.
- "Tokens per chunk block" is renamed to "Chunk block token count" (0 or less = off).
- New order of the fields on the settings page.

## [1.0.0] - Initial Release
