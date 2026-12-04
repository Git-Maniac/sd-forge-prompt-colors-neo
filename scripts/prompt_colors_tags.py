# Looks up a word of the prompt in the tag file that TagComplete uses (for the hover popup).
#
# WHY IS THIS IN PYTHON?
#   The tag files are big (the newest one has about 350000 tags). Python reads such a file easily, and
#   keeping it here means the browser never has to load it. The browser only sends one small request.
#
# The browser asks this small API (the text of the prompt field and the position under the mouse):
#     POST /prompt_colors/tag    {"text": "1girl, long hair", "position": 9}
# The word at that position is found here ("long hair", then "long") and looked up. The answer is
# the lines of the popup, ready to show:
#     {"found": true, "lines": [["pc-tip-source", "danbooru"], ["pc-tip-tag", "long_hair"], ...]}
# or {"found": false}.
# If the function is switched off (see load_file) the answer is {"found": false, "off": true}.
#
# The file is the one that is chosen in the TagComplete settings ("Tag filename", option tac_tagFile).
# Every line of the file is:   tag, category number, number of posts, "alias1,alias2,..."

import csv
import os
import re

from fastapi import Body

from modules import script_callbacks, shared


# ===============================================================
# 1. Fixed values
# ===============================================================

# the tags folder of TagComplete (the extensions folder is two levels above this file)
# (it is built from the place of this file, so it works on every computer and in every folder)
EXTENSIONS_DIR = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
TAGS_DIR = os.path.join(EXTENSIONS_DIR, "sd-webui-tagcomplete-neo", "tags")

# the names of the category numbers
# (every site has its own numbers, so the number alone would be a wrong or empty name for another site)
DANBOORU_CATEGORIES = {0: "general", 1: "artist", 3: "copyright", 4: "character", 5: "meta"}
E621_CATEGORIES = {0: "general", 1: "artist", 2: "contributor", 3: "copyright", 4: "character", 5: "species", 6: "invalid", 7: "meta", 8: "lore"}

# The merged files (danbooru AND e621) use the danbooru numbers 0-5 and the e621 numbers + 7 (so 7-15).
# TagComplete does the same: numbers up to 5 are danbooru, 6 and more are e621.
# (the merged names are built from the two lists above, so every name stands in only one place)
MERGED_FIRST_E621 = 6
MERGED_CATEGORIES = dict(DANBOORU_CATEGORIES)
for number, name in E621_CATEGORIES.items():
    MERGED_CATEGORIES[number + 7] = name

# how many aliases the popup shows (some tags have hundreds, the popup would be bigger than the screen)
MAX_ALIASES = 15

# A word with fewer letters than this is NOT shown if it is only an alias of a tag. (Why? In a sentence, little
# words like "a" or "is" are aliases of some tags by chance ("a" of "a_(phrase)", "is" of "rock"), and a popup for
# them would only confuse. A short word that is a real tag is still shown, for example ":d", "4k" or "3d".)
MIN_ALIAS_LENGTH = 3

# how many words a group around the mouse can have at most (see add_group_candidates). 6 words are enough for
# nearly all tags (98.5 percent of the tags have 5 words or less), and more would only make more look ups.
MAX_GROUP_WORDS = 6

# how many texts one request may look up at most (a request from outside must not make the server work for long)
# (with 6 words per group there are about 23 texts at most for one word, so 40 is never reached by a real request)
MAX_CANDIDATES = 40

# the characters that are taken away from both ends of a word (see strip_punctuation)
PUNCTUATION = ".,;:!?\"'“”‘’"

# What is loaded. The tag file is read only ONCE (see load_file).
#   loaded    True as soon as the file is read
#   off       True if the function is switched off (until the WebUI is restarted)
#   file      the name of the file in small letters
#   tags      tag -> (category number, posts, list of aliases)
#   aliases   alias -> tag
#   names     category number -> name of the category
state = {"loaded": False, "off": False, "file": "", "tags": {}, "aliases": {}, "names": {}}


# ===============================================================
# 2. Small helpers
# ===============================================================

# a word of the prompt -> the form that is used in the tag file
# "Long Hair" -> "long_hair",  "name \(series\)" -> "name_(series)"
# (the files have only small letters, _ instead of spaces and no \ before brackets, but a prompt can
#  have them in any form, so both sides are changed to the same form before they are compared)
def normalize(word):
    word = str(word).strip().lower()
    word = word.replace("\\(", "(")
    word = word.replace("\\)", ")")
    return "_".join(word.split())    # every row of spaces becomes one _


# is this a file with the tags of danbooru AND e621 together?
# (these files need their own category names and a different way to find the source, see below)
def is_merged(file_name):
    name = file_name.lower()
    if "danbooru" not in name:
        return False
    return "e621" in name


# which names for the category numbers fit to this file
# (the merged check comes first, because the name of a merged file also contains "danbooru" and "e621")
def pick_names(file_name):
    name = file_name.lower()
    if is_merged(name):
        return MERGED_CATEGORIES
    if "danbooru" in name:
        return DANBOORU_CATEGORIES
    if "e621" in name:
        return E621_CATEGORIES
    return {}    # unknown file: the number is shown as it is, a wrong name would be worse than a number


# where a tag comes from, only from what the chosen file says:
#   - a merged file (danbooru AND e621): from the category number (up to 5 danbooru, 6 and more e621)
#   - another file: from the NAME of the file ("danbooru", "e621" or "derpibooru")
# (no other file is read for this, the popup must only use the file that is chosen in TagComplete)
def find_source(category):
    file_name = state["file"]

    if is_merged(file_name):
        if category >= MERGED_FIRST_E621:
            return "e621"
        return "danbooru"

    for site in ("danbooru", "e621", "derpibooru"):
        if site in file_name:
            return site
    return ""    # an unknown file: no source line is better than a guess


# ===============================================================
# 2b. Find the words under the mouse
# ===============================================================
# The browser sends the whole text of the prompt field and the position of the character under the mouse.
# Here the words to look up are found.
# (This is done here and not in the browser, because the browser would need the same rules in JavaScript.
#  Rules like these are simpler to write and to test in Python.)

# these characters end a tag (a tag can have spaces inside, like "long hair")
# (tags are separated by commas in a prompt, and brackets, | and < > are prompt syntax, not part of a tag)
TAG_END_CHARS = ",\n()[]{}|<>"


# The browser counts a character outside of the basic characters (for example an emoji) as 2 positions,
# Python counts it as 1. This gives the Python position for a position of the browser.
# (without this, a prompt with an emoji in front of the mouse would find a word that is 1 or more
#  characters too far to the right)
def browser_to_python_position(text, position):
    # "utf-16-le" is the way the browser counts: every unit takes 2 bytes
    data = text.encode("utf-16-le")
    before = data[: position * 2].decode("utf-16-le", errors="ignore")
    return len(before)


# is the character at this position a tag end?
# A bracket with a \ in front of it (like \( ) is part of the tag.
# (in the prompt the brackets of tags like "name_(series)" are written as \( and \), so that the
#  WebUI does not take them as emphasis brackets. They must not cut the tag in two.)
def is_tag_end(text, position):
    if position < 0 or position >= len(text):
        return False

    character = text[position]
    if character not in TAG_END_CHARS:
        return False

    is_escaped = position > 0 and text[position - 1] == "\\" and character in "()"
    return not is_escaped


# is the character at this position a space, a tab or a new line?
def is_space(text, position):
    return text[position].isspace()


# cuts a weight like ":1.2" at the end of a text
# (a weight is not part of the tag name: "(blue eyes:1.2)" is the tag "blue eyes")
def cut_weight(text):
    return re.sub(r":\s*-?[\d.]+\s*$", "", text)


# the position where the tag around "position" starts (the tag ends at a tag end character)
def find_tag_start(text, position):
    start = position
    while start > 0 and not is_tag_end(text, start - 1):
        start -= 1
    return start


# the position of the last character of the tag around "position"
def find_tag_end(text, position):
    end = position
    while end + 1 < len(text) and not is_tag_end(text, end + 1):
        end += 1
    return end


# splits the text from position "first" to position "last" into words, at the spaces
# gives a list of (word, position of its first character, position of its last character)
# (the positions are needed to know WHICH word the mouse is on)
def split_words(text, first, last):
    words = []
    position = first

    while position <= last:
        # skip the spaces in front of a word
        if is_space(text, position):
            position += 1
            continue

        # the word goes on until the next space (or the end)
        word_start = position
        while position <= last and not is_space(text, position):
            position += 1
        words.append((text[word_start:position], word_start, position - 1))

    return words


# the number of the word in the list that has the text position "position", or -1 if there is none
def find_word_index(words, position):
    for index in range(len(words)):
        word, first, last = words[index]
        if first <= position <= last:
            return index
    return -1


# takes punctuation away from both ends of a text: "cliffs." -> "cliffs"
# (in a sentence a word is often followed by a . or ! or ?, but the tag does not have it.
#  Only the ends are cleaned, so a . or ! inside of a tag stays.)
def strip_punctuation(text):
    return text.strip(PUNCTUATION)


# adds a text to the list of words to look up (if it is not empty and not in the list yet)
# The text is added as it is, and - if it has punctuation at its ends - once more without the punctuation.
# (the text as it is comes first, because a few tags really end with punctuation, like "...?!")
def add_candidate(candidates, text):
    text = cut_weight(text).strip()

    for version in (text, strip_punctuation(text)):
        if version != "" and version not in candidates:
            candidates.append(version)


# adds the groups of 2 or more words around the word with the number "index", the longest groups first
# (Why? In a sentence like "a girl with huge breasts" the tag is only a part of the words, here "huge breasts".
#  The longer a group is, the more exact it is, so the longest tag that exists is the best answer.)
def add_group_candidates(candidates, words, index):
    longest = min(MAX_GROUP_WORDS, len(words))

    for size in range(longest, 1, -1):
        # the first word of a group can be at the mouse word, or before it, up to size - 1 words before it
        # (and the group must not go behind the last word)
        earliest = max(0, index - size + 1)
        latest = min(index, len(words) - size)

        for first in range(earliest, latest + 1):
            group = " ".join(word for word, _, _ in words[first : first + size])
            add_candidate(candidates, group)


# the words to look up for the text position "position", the best first:
#   1. the whole tag between two tag ends (without a weight like :1.2), for example "long hair"
#   2. groups of words around the mouse, the longest first, for example "sling bikini kneeling", "sling bikini"
#   3. only the one word under the mouse, for example "long" (and the same without punctuation)
# gives an empty list if the position is not on a letter (outside of the text, a tag end or a space)
# (Why so many? Many tags have spaces, but a user can also write a sentence or tags without commas.
#  Then the tag is only a part of the words between two commas, and the groups find it.)
def get_candidates(text, position):
    # no popup when the mouse is not on a letter, a popup for a comma or a space would be confusing
    if position < 0 or position >= len(text):
        return []
    if is_tag_end(text, position) or is_space(text, position):
        return []

    tag_start = find_tag_start(text, position)
    tag_end = find_tag_end(text, position)

    candidates = []

    # 1. the whole tag
    add_candidate(candidates, text[tag_start : tag_end + 1])

    # 2. the groups of words around the mouse
    words = split_words(text, tag_start, tag_end)
    index = find_word_index(words, position)
    if index == -1:
        return candidates
    add_group_candidates(candidates, words, index)

    # 3. the one word under the mouse
    add_candidate(candidates, words[index][0])
    return candidates


# ===============================================================
# 3. Read the tag file
# ===============================================================

# the name of the file that TagComplete uses (or None if there is none)
def get_tag_file_name():
    name = str(getattr(shared.opts, "tac_tagFile", "") or "")
    if name == "" or name == "None":
        return None

    # only the name of the file, never a path: the value comes from a settings file that can be changed,
    # and a path like "..\..\secret.csv" must not lead out of the tags folder
    return os.path.basename(name)


# one line of the file -> (tag, category number, posts, list of aliases), or None if the line is not a tag
def parse_row(row):
    if len(row) < 3 or row[0] == "":
        return None

    # a line like "masterpiece,5,Quality tag" has no post number, it is skipped
    # (a broken line must not stop the whole file from loading)
    if not row[1].isdigit() or not row[2].isdigit():
        return None

    alias_list = []
    if len(row) > 3 and row[3] != "":
        alias_list = row[3].split(",")

    return (normalize(row[0]), int(row[1]), int(row[2]), alias_list)


# adds one tag (and its aliases) to the two dictionaries
def add_tag(tags, aliases, tag, category, posts, alias_list):
    # the first line wins (the file is sorted by posts, so the first line is the one with the most posts)
    if tag in tags:
        return
    tags[tag] = (category, posts, alias_list)

    for alias in alias_list:
        alias = normalize(alias)

        # an alias that is already used keeps its first tag (again the one with the most posts)
        if alias == "" or alias in aliases:
            continue
        aliases[alias] = tag


# reads the whole file, gives the two dictionaries (tags and aliases)
# (two dictionaries, because a look up in a dictionary is fast, also with 350000 tags)
def read_tag_file(path):
    tags = {}
    aliases = {}

    # newline="" is what the csv module wants, so that line breaks inside of a quoted alias list are kept
    with open(path, "r", encoding="utf-8", newline="") as file:
        for row in csv.reader(file):
            parsed = parse_row(row)
            if parsed is None:
                continue
            tag, category, posts, alias_list = parsed
            add_tag(tags, aliases, tag, category, posts, alias_list)

    return tags, aliases


# switches the function off until the WebUI is restarted (the settings are not changed)
# (the message tells the user WHY there is no popup, otherwise it would look like a bug)
def switch_off(reason):
    state["off"] = True
    print("[Prompt Colors] " + reason + ": the tag popup is off")


# Reads the tag file ONCE: the file that is chosen in the TagComplete settings, the first time a word is
# looked up (the settings are loaded by then). After that the file is never read again, a changed choice
# or a changed file is used after the WebUI is restarted.
# The function is switched off if TagComplete is not installed, or if no valid file is chosen at that first time.
# Returns True if there is a file to search in.
# (Why only once and why at the first look up? Reading takes about a second, and a user who never hovers
#  a word should not pay for it at the start of the WebUI. And at the first look up the settings are
#  surely loaded, which is not sure when this script is started.)
def load_file():
    if state["loaded"]:
        return True
    if state["off"]:
        return False    # the reason was printed already, so nothing is printed again

    # no TagComplete: there is no tag file to read
    if not os.path.isdir(TAGS_DIR):
        switch_off("the extension TagComplete (sd-webui-tagcomplete-neo) was not found")
        return False

    # TagComplete has "None" or nothing chosen
    file_name = get_tag_file_name()
    if file_name is None:
        switch_off("no TagComplete tag file is chosen")
        return False

    # the chosen file does not exist (for example it was deleted)
    path = os.path.join(TAGS_DIR, file_name)
    if not os.path.isfile(path):
        switch_off("the TagComplete tag file " + file_name + " was not found")
        return False

    tags, aliases = read_tag_file(path)
    state["tags"] = tags
    state["aliases"] = aliases
    state["names"] = pick_names(file_name)
    state["file"] = file_name.lower()
    state["loaded"] = True    # set last: only now a look up may use the dictionaries
    print(f"[Prompt Colors] tag file loaded: {file_name} ({len(tags)} tags)")
    return True


# ===============================================================
# 4. Look up words
# ===============================================================

# looks up one word, gives the answer for the popup or None
def find_word(word):
    key = normalize(word)
    if key == "":
        return None

    # the word is a tag
    tag = key
    via_alias = False

    # or the word is an alias of a tag (for example "boobs" for "breasts"), then the tag is shown,
    # because the user wants to know what the word means for the tag file
    if tag not in state["tags"]:
        tag = state["aliases"].get(key)
        via_alias = True
    if tag is None:
        return None

    # a very short word that is only an alias is ignored (see MIN_ALIAS_LENGTH)
    if via_alias and len(key) < MIN_ALIAS_LENGTH:
        return None

    category, posts, alias_list = state["tags"][tag]
    return {
        "found": True,
        "tag": tag,
        "source": find_source(category),
        "category": state["names"].get(category, "category " + str(category)),
        "posts": posts,
        "aliases": alias_list[:MAX_ALIASES],
        "matched": word,
        "via_alias": via_alias,
    }


# the words are tried in the given order, the first one that is found is the answer
# (gives None if no word is found)
# (the order matters: the whole tag "long hair" is better than the single word "long")
def find_first(words):
    for word in words[:MAX_CANDIDATES]:
        answer = find_word(word)
        if answer is not None:
            return answer
    return None


# the lines of the popup, every line is [css class, text]
# (the popup text is made here, so the browser only has to show the lines and has no rules of its own.
#  The css class is the name of the style in style.css that is used for the line.)
def make_lines(answer):
    lines = []

    # the source is the first line, so it is the first thing the user sees
    if answer["source"] != "":
        lines.append(["pc-tip-source", answer["source"]])

    lines.append(["pc-tip-tag", answer["tag"]])

    # format(number, ",") writes 6657377 as 6,657,377, which is easier to read
    lines.append(["pc-tip-info", answer["category"] + "  ·  " + format(answer["posts"], ",") + " posts"])

    # if the word of the prompt was an alias, say so, otherwise the shown tag looks like a different word
    if answer["via_alias"]:
        lines.append(["pc-tip-alias", "“" + answer["matched"] + "” is an alias of this tag"])
    if len(answer["aliases"]) > 0:
        lines.append(["pc-tip-alias", "Aliases: " + ", ".join(answer["aliases"])])

    return lines


# the answer for one request of the browser
#   payload: {"text": the text of the prompt field, "position": the position of the character under the mouse}
def answer_request(payload):
    text = str(payload.get("text", ""))

    # the position must be a number (a request from outside can send anything)
    try:
        position = int(payload.get("position", -1))
    except (TypeError, ValueError):
        return {"found": False}

    # "off": the browser stops asking, so it does not send a request for every hover for nothing
    if not load_file():
        return {"found": False, "off": True}

    position = browser_to_python_position(text, position)
    answer = find_first(get_candidates(text, position))
    if answer is None:
        return {"found": False}

    return {"found": True, "lines": make_lines(answer)}


# ===============================================================
# 5. The API
# ===============================================================

def add_api(demo, app):
    @app.post("/prompt_colors/tag")
    def tag_route(payload: dict = Body(...)):
        # an error here must never break the WebUI or the prompt field: the user just gets no popup
        try:
            return answer_request(payload)
        except Exception as error:
            print(f"[Prompt Colors] tag search failed: {error}")
            return {"found": False}


script_callbacks.on_app_started(add_api)
