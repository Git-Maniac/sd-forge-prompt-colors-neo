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
#     {"show": true, "lines": [["pc-tip-source", "danbooru"], ["pc-tip-tag", "long_hair"], ...]}
# If no tag or alias is found (or the mouse is not on a word at all: a comma, a space, outside of the text),
# there is no popup:
#     {"show": false}
# If the function is switched off (see load_file) the answer is {"show": false, "off": true}.
#
# The file is the one that is chosen in the TagComplete settings ("Tag filename", option tac_tagFile).
# Every line of the file is:   tag, category number, number of posts, "alias1,alias2,..."

import csv
import os
import re
import threading
from urllib.parse import quote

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

# The names of the derpibooru numbers. Derpibooru has no list of its own in the files, so the names are taken
# from what the tags of each number are: 5 has "safe" and "explicit" (the rating), 7 has "twilight_sparkle" and
# "rainbow_dash" (characters), 3 has "pony" and "unicorn" (species), 4 has "oc" (original characters),
# 8 has "screencap" and "edit" (where the picture comes from), 9 has "artist_needed" (a mistake in the data),
# 11 has "fallout_equestria" (fan-made series), 1 has "g4" (official series), 6 has "anthro" (the body shape).
# These names are NOT from derpibooru itself. The number 10 has no tag in the file, its name is a guess.
DERPIBOORU_CATEGORIES = {
    0: "general", 1: "series (official)", 3: "species", 4: "oc", 5: "rating", 6: "body type",
    7: "character", 8: "origin", 9: "error", 10: "spoiler", 11: "series (fan-made)",
}

# The English dictionary has only one number, 0. The number after it is how often the word is used.
DICTIONARY_CATEGORIES = {0: "word"}

# The merged files (danbooru AND e621) use the danbooru numbers 0-5 and the e621 numbers + 7 (so 7-15).
# TagComplete does the same: numbers up to 5 are danbooru, 6 and more are e621.
# (the merged names are built from the two lists above, so every name stands in only one place)
MERGED_FIRST_E621 = 6
MERGED_CATEGORIES = dict(DANBOORU_CATEGORIES)
for number, name in E621_CATEGORIES.items():
    MERGED_CATEGORIES[number + 7] = name

# the search pages of the sites, the tag is added at the end (used by the double click, see make_url)
SEARCH_PAGES = {
    "danbooru": "https://danbooru.donmai.us/wiki_pages/",
    "e621": "https://e621.net/wiki_pages/",
    "derpibooru": "https://derpibooru.org/search?q=",
}

# how many aliases the popup shows (some tags have hundreds, the popup would be bigger than the screen)
MAX_ALIASES = 15

# how many words a group around the mouse can have at most (see add_group_candidates). 6 words are enough for
# nearly all tags (98.5 percent of the tags have 5 words or less), and more would only make more look ups.
MAX_GROUP_WORDS = 6

# how many texts one request may look up at most (a request from outside must not make the server work for long)
# (with 6 words per group there are about 23 groups at most for one word, and a group has up to 4 versions, see
#  add_candidate. 100 is enough for that, and it is still a small number for the server.)
MAX_CANDIDATES = 100

# the characters that are taken away from both ends of a word (see strip_punctuation)
PUNCTUATION = ".,;:!?\"'“”‘’"

# What is loaded. The tag file is read only ONCE (see load_file).
#   loaded    True as soon as the file is read
#   off       True if the function is switched off (until the WebUI is restarted)
#   file      the name of the file in small letters
#   tags      tag -> (category number, posts, list of aliases)
#   aliases   alias -> tag
#   names     category number -> name of the category
#   count     how the number in the third column is called: "posts" (tag files) or "uses" (dictionary)
#   symbols   the tags with a bracket, | < or > that are not the normal "name_(series)" kind,
#             the longest first, every entry is (tag, [the ways to write it in a prompt])
#   loading   True as soon as the background thread is started (so it is started only once)
state = {"loaded": False, "loading": False, "off": False, "file": "", "tags": {}, "aliases": {}, "names": {}, "count": "posts", "symbols": []}

# only one thread may start the loading (see load_file)
load_lock = threading.Lock()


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


# is this a derpibooru file (the name has "derpibooru" in it, like *derpibooru*.csv)?
# (the same rule as for danbooru and e621: the name only has to contain the site name)
# (only then the derpibooru names, the source "derpibooru" and the web search are used,
#  a file of another site must never get them)
def is_derpibooru(file_name):
    return "derpibooru" in file_name.lower()


# is this a file with the tags of danbooru AND e621 together?
# (these files need their own category names and a different way to find the source, see below)
def is_merged(file_name):
    name = file_name.lower()
    if "danbooru" not in name:
        return False
    return "e621" in name


# is this the English dictionary (words and how often they are used, no tags)?
def is_dictionary(file_name):
    return "englishdictionary" in file_name.lower()


# the word for the number in the third column: the dictionary counts "uses", the tag files count "posts"
# (a word is not a post, so "3,400,031,103 posts" for "that" would be wrong)
def pick_count_word(file_name):
    if is_dictionary(file_name):
        return "uses"
    return "posts"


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
    if is_derpibooru(name):
        return DERPIBOORU_CATEGORIES
    if is_dictionary(name):
        return DICTIONARY_CATEGORIES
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

    for site in ("danbooru", "e621"):
        if site in file_name:
            return site

    if is_derpibooru(file_name):
        return "derpibooru"

    if is_dictionary(file_name):
        return "english dictionary"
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

# these characters end a sentence, if a space or the end of the text is right behind them (see is_sentence_end)
SENTENCE_END_CHARS = ".!?"

# The characters of TAG_END_CHARS that can be part of a symbol tag (like ">_<", ";)" or "|_|"). The comma and the
# line break are not here: a tag never has them.
SYMBOL_CHARS = "()[]{}|<>"

# The characters that get a \ in front of them when the tag is written in a prompt: Stable Diffusion takes a
# ( ) [ ] as a sign for emphasis, so a tag like ";)" is written as ";\)" there.
ESCAPED_CHARS = "()[]"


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


# is the character at this position the end of a sentence? That is a . or ! or ? with a space, a line break
# or the end of the text right behind it.
# (Why? In a sentence like "a girl on the beach. she smiles!" the sentences must be looked up one by one.
#  But a . ! or ? INSIDE of a tag must not cut it: "love_live!", "d.va", ":d" and "?!" are real tags. Inside of
#  a tag there is no space right behind the character, so the check "space behind it" tells them apart.)
def is_sentence_end(text, position):
    if position < 0 or position >= len(text):
        return False
    if text[position] not in SENTENCE_END_CHARS:
        return False

    # at the end of the text, or a space behind it
    if position + 1 == len(text):
        return True
    return is_space(text, position + 1)


# the position where the tag around "position" starts
# (the tag ends at a tag end character, or after the end of a sentence)
def find_tag_start(text, position):
    start = position
    while start > 0 and not is_tag_end(text, start - 1) and not is_sentence_end(text, start - 1):
        start -= 1
    return start


# the position of the last character of the tag around "position"
# (the sentence end sign is the last character of the tag: "love_live!" keeps its "!", the stripped version
#  without it is tried too, see add_candidate)
def find_tag_end(text, position):
    end = position
    while end + 1 < len(text) and not is_tag_end(text, end + 1) and not is_sentence_end(text, end):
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
# If the punctuation is a word of its own, like the "!?" in "a !?", the text is NOT changed: cleaning it would
# leave "a " and the text would be looked up as another word.
def strip_punctuation(text):
    cleaned = text.strip(PUNCTUATION)

    # a space is now at the end or at the start: the punctuation was a word of its own
    if cleaned != cleaned.strip():
        return text
    return cleaned


# adds a text to the list of words to look up (if it is not empty and not in the list yet)
# The versions are tried in this order:
#   1. the text as it is (a tag can look like a weight: "1:1" is a tag, and some tags end with punctuation)
#   2. the text without a weight at the end ("blue eyes:1.2" -> "blue eyes")
#   3. both of them without punctuation at the ends ("cliffs." -> "cliffs")
# (the order matters: the more exact version must be tried first, the first one that is found is the answer)
def add_candidate(candidates, text):
    as_it_is = text.strip()
    without_weight = cut_weight(as_it_is).strip()

    versions = [
        as_it_is,
        without_weight,
        strip_punctuation(as_it_is),
        strip_punctuation(without_weight),
    ]
    for version in versions:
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
# 2c. Symbol tags
# ===============================================================
# Some tags are made only of signs, for example ">_<", ";)", "|_|" or ":>". The signs ) ( ] [ } { | < > cut a tag
# in a prompt (see TAG_END_CHARS), so these tags can not be found by the normal search. Here they are looked
# for first: the tag is searched in the text around the mouse.
# (Only about 300 tags are like this, so looking at all of them for one hover is fast.)


# is this tag a symbol tag? It has one of SYMBOL_CHARS, but it is not the normal kind with a part in brackets, like
# "d.va_(overwatch)" or "stelle_(honkai:_star_rail)". That kind is written with \( and \) in a prompt and is found by
# the normal search.
def is_symbol_tag(tag):
    # take all parts in brackets away: "d.va_(overwatch)" -> "d.va_"
    rest = re.sub(r"\([^()]*\)", "", tag)

    # a sign is left over: ">_<", ";)", "|_|" (the part in brackets could not be taken away)
    for character in SYMBOL_CHARS:
        if character in rest:
            return True

    # only signs were in the tag and the brackets took them away, for example "(o)_(o)": nothing but "_" is left
    return not any(character.isalnum() for character in rest)


# the tag as it is written in a prompt: a \ in front of ( ) [ ]  (";)" becomes ";\)")
def make_escaped_form(tag):
    escaped = ""
    for character in tag:
        if character in ESCAPED_CHARS:
            escaped += "\\"
        escaped += character
    return escaped


# the length of a symbol entry (it is used to sort the list)
def symbol_length(entry):
    return len(entry[0])


# builds the list of the symbol tags from all tags (it is done once, when the tag file is loaded)
# Every entry is (tag, [the ways to write it in a prompt]). The longest tags are first, so ">:)" is tried
# before ":)" (otherwise the short tag would be found inside of the long one).
def build_symbol_list(tags):
    symbols = []
    sign_set = frozenset(SYMBOL_CHARS)

    for tag in tags:
        # most tags have none of the signs: this check is fast and skips them
        if sign_set.isdisjoint(tag):
            continue
        if not is_symbol_tag(tag):
            continue

        forms = [tag]
        escaped = make_escaped_form(tag)
        if escaped != tag:
            forms.append(escaped)
        symbols.append((tag, forms))

    symbols.sort(key=symbol_length, reverse=True)
    return symbols


# is the character at this position a border of a tag: a space, a line break, a comma, or outside of the text?
# (A symbol tag must have such a border on both sides, otherwise the signs only belong to some other text. For
#  example ":)" in "(smile:)" is not the tag, but ":)" in "a, :), b" is.)
def is_border(text, position):
    if position < 0 or position >= len(text):
        return True
    return text[position].isspace() or text[position] == ","


# does this form of a symbol tag stand in the text, with the position "position" inside of it?
def form_covers_position(text, form, position):
    # only the part of the text where the form can cover the position is searched (a short part, so it is fast)
    window_start = max(0, position - len(form) + 1)
    window_end = min(len(text), position + len(form))

    start = text.find(form, window_start, window_end)
    while start != -1:
        end = start + len(form)
        covers = start <= position < end
        if covers and is_border(text, start - 1) and is_border(text, end):
            return True
        start = text.find(form, start + 1, window_end)

    return False


# the symbol tag that stands at the position of the mouse, or None
def find_symbol_tag(text, position):
    # the tag file has small letters only. The text is made small too, but only if this does not change the
    # length (the positions must stay the same)
    lowered = text.lower()
    if len(lowered) != len(text):
        lowered = text

    for tag, forms in state["symbols"]:
        for form in forms:
            if form_covers_position(lowered, form, position):
                return tag
    return None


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
# "posts" is a number, or - if the third column has a text, like "Quality tag" in extra-quality-tags.csv - this text
# (so these files can be used too, the text is shown in the popup instead of the number)
def parse_row(row):
    if len(row) < 3 or row[0] == "":
        return None

    # a line without a category number is broken, it is skipped
    # (a broken line must not stop the whole file from loading)
    if not row[1].isdigit():
        return None

    # the third column: a number, or a text
    posts = row[2].strip()
    if posts.isdigit():
        posts = int(posts)
    elif posts == "":
        return None

    alias_list = []
    if len(row) > 3 and row[3] != "":
        alias_list = row[3].split(",")

    return (normalize(row[0]), int(row[1]), posts, alias_list)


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
def find_tag_file():
    # no TagComplete: there is no tag file to read
    if not os.path.isdir(TAGS_DIR):
        switch_off("the extension TagComplete (sd-webui-tagcomplete-neo) was not found")
        return None

    # TagComplete has "None" or nothing chosen
    file_name = get_tag_file_name()
    if file_name is None:
        switch_off("no TagComplete tag file is chosen")
        return None

    # the chosen file does not exist (for example it was deleted)
    path = os.path.join(TAGS_DIR, file_name)
    if not os.path.isfile(path):
        switch_off("the TagComplete tag file " + file_name + " was not found")
        return None

    return file_name


# reads the file (the slow part, about a second), it runs in the background thread
def read_everything(file_name):
    path = os.path.join(TAGS_DIR, file_name)
    tags, aliases = read_tag_file(path)
    state["tags"] = tags
    state["aliases"] = aliases
    state["names"] = pick_names(file_name)
    state["count"] = pick_count_word(file_name)
    state["symbols"] = build_symbol_list(tags)
    state["file"] = file_name.lower()
    state["loaded"] = True    # set last: only now a look up may use the dictionaries
    print(f"[Prompt Colors] tag file loaded: {file_name} ({len(tags)} tags)")
    return True


# Starts reading the tag file in the background (only the first time) and tells how it is going.
# Returns "ready" (the file is read), "off" (there is no file to read) or "loading" (still reading).
# (Why a background thread? Reading takes about a second. If the request waited for it, the user would see
#  nothing at all. Now the request answers at once, and the popup can say "Loading tag list".)
def load_file():
    if state["loaded"]:
        return "ready"
    if state["off"]:
        return "off"    # the reason was printed already, so nothing is printed again

    # the lock makes sure that only ONE thread is started, even if two requests come at the same time
    with load_lock:
        if not state["loading"]:
            # the quick checks are done HERE, not in the thread: if there is no file to read
            # (no TagComplete, "None" chosen, file missing), the answer is "off" at once and the popup
            # never says "Loading tag list" for a list that will never come
            file_name = find_tag_file()
            if file_name is None:
                return "off"
            state["loading"] = True
            threading.Thread(target=run_loading, args=(file_name,), daemon=True).start()

    # the thread may have been very fast: look again
    if state["loaded"]:
        return "ready"
    if state["off"]:
        return "off"
    return "loading"


# the work of the background thread
# (an error must not stay unseen: without this the popup would say "Loading tag list" forever)
def run_loading(file_name):
    try:
        read_everything(file_name)
    except Exception as error:
        switch_off("the tag file could not be read (" + str(error) + ")")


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

    category, posts, alias_list = state["tags"][tag]
    return {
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

    # a number is written with separators (6657377 as 6,657,377), which is easier to read, and it is followed by
    # "posts" or "uses". A text from the file (like "Quality tag") is shown as it is.
    count = answer["posts"]
    if isinstance(count, int):
        count = format(count, ",") + " " + state["count"]
    lines.append(["pc-tip-info", answer["category"] + "  ·  " + count])

    # if the word of the prompt was an alias, say so, otherwise the shown tag looks like a different word
    if answer["via_alias"]:
        lines.append(["pc-tip-alias", "“" + answer["matched"] + "” is an alias of this tag"])
    if len(answer["aliases"]) > 0:
        lines.append(["pc-tip-alias", "Aliases: " + ", ".join(answer["aliases"])])

    return lines


# the web page that searches this tag (for the double click), or "" if the source has no such page
# (only danbooru, e621 and derpibooru are known here, so the other sources get no link instead of a wrong one)
# (quote: a tag can have signs like & or # that would break the address, for example "rock_&_roll")
def make_url(answer):
    page = SEARCH_PAGES.get(answer["source"])
    if page is None:
        return ""
    return page + quote(answer["tag"], safe="")


# the reply for a found tag: the lines of the popup and the page for the double click
def make_reply(answer):
    return {"show": True, "lines": make_lines(answer), "url": make_url(answer)}


# the answer for one request of the browser
#   payload: {"text": the text of the prompt field, "position": the position of the character under the mouse}
def answer_request(payload):
    text = str(payload.get("text", ""))

    # the position must be a number (a request from outside can send anything)
    try:
        position = int(payload.get("position", -1))
    except (TypeError, ValueError):
        return {"show": False}

    status = load_file()

    # "off": the browser stops asking, so it does not send a request for every hover for nothing
    if status == "off":
        return {"show": False, "off": True}

    position = browser_to_python_position(text, position)

    # the file is still being read: we do not know yet if the word is a tag, so the popup only says that
    # (it is shown only on a word, not on a comma or a space, like the real popup)
    if status == "loading":
        if len(get_candidates(text, position)) == 0:
            return {"show": False}
        return {"show": True, "lines": [["pc-tip-info", "Loading tag list"]]}

    # a symbol tag like ">_<" or ";)" is looked for first, because the normal search would cut it at the signs
    symbol = find_symbol_tag(text, position)
    if symbol is not None:
        answer = find_word(symbol)
        if answer is not None:
            return make_reply(answer)

    # the mouse is not on a word (a comma, a space, outside of the text): no popup
    candidates = get_candidates(text, position)
    if len(candidates) == 0:
        return {"show": False}

    # no tag and no alias found: no popup
    answer = find_first(candidates)
    if answer is None:
        return {"show": False}

    return make_reply(answer)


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
            return {"show": False}


script_callbacks.on_app_started(add_api)
