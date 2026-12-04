# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.0.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Added
- Tag word popup: when the mouse rests on a word in a prompt box, a popup shows the source (danbooru, e621 or derpibooru), the tag, the category, the number of posts and the aliases. A word that is an alias of a tag is found too.
- The popup uses the tag file that is chosen in the TagComplete settings ("Tag filename"). It is read once, at the first look up. If TagComplete is not installed or no valid tag file is chosen, the popup is switched off until the WebUI is restarted.
- The word search and the text of the popup are made by the server (`scripts/prompt_colors_tags.py`, API `POST /prompt_colors/tag`), the browser only sends the text and the position of the mouse and shows the lines it gets back.
- Setting "Tag word popup delay in ms" (default 500, 0 = at once, -1 or empty = off).
- Hint texts on the settings page: the popup needs the extension `sd-webui-tagcomplete-neo`, wildcards need the extension `sd-dynamic-prompts-neo`.

### Changed
- All settings of this extension are read only once, when the page is loaded. A changed value is used after the page is loaded again (F5).
- Setting "Response delay in ms" is renamed to "Color response delay in ms". Its default is 500, 0 is possible now (as fast as allowed, 50 ms), -1 switches it off. An empty, invalid or negative value switches a function off.
- "Tokens per chunk block" is renamed to "Chunk block token count" (0 or less = off).
- New order of the fields on the settings page.

## [1.0.0] - Initial Release
