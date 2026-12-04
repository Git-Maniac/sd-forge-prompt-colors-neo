# Settings page of the Prompt Colors extension.
# In the WebUI: Settings -> Extensions -> Prompt Colors
#
# Each line is: name, text in the settings (with a fixed hint), color used at the start.
# The hint in the text is NOT changed automatically. If you change a color
# in the third column, change the hint in the second column too (or leave it,
# then it still shows the original color of the extension).

import gradio as gr

from modules import script_callbacks, shared

# The colors are the ones of Visual Studio Code (theme "Dark+"):
#   brackets {} () []  -> the bracket pair colors (gold, orchid, light blue)
#   comment            -> comment green
#   wildcard           -> string orange
#   $ % | <>           -> variable, keyword, control keyword and type colors
KEYWORDS = "BREAK, AND, ADDCOMM, ADDBASE, ADDCOL, ADDROW, score_9, score_8_up, score_7_up, score_6, score_5, score_4"

# (the layout of the settings page, for example which field starts a new row, is in style.css.
#  The order of this list is the order of the fields on the page, so a field is moved by moving its line.)
COLORS = [
    ("keyword", "Keywords color  (default #dcdcaa)", "#dcdcaa"),
    ("curly", "{ }   curly brackets color  (default #ffd700)", "#ffd700"),
    ("round", "( )   round brackets color  (default #da70d6)", "#da70d6"),
    ("square", "[ ]   square brackets color  (default #179fff)", "#179fff"),
    ("angle", "< >   angle brackets color  (default #4ec9b0)", "#4ec9b0"),
    ("pipe", "|   pipe color  (default #c586c0)", "#c586c0"),
    ("dollar", "$( )   Dollar color  (default #9cdcfe)", "#9cdcfe"),
    ("percent", "%{ }   percent color  (default #569cd6)", "#569cd6"),
    ("comment", "#  //  /* */   comments color  (default #6a9955)", "#6a9955"),
    ("weight", ":1.2   weight color  (default #da70d6)", "#da70d6"),
    ("wildcard", "__name__   wildcard color  (default #ce9178)", "#ce9178"),
    ("error", "bracket unbalanced color  (default #ff1212)", "#ff1212"),
]


# adds a hint text to the settings page (it is only shown, nothing is saved), its place is set in style.css
# OptionHTML has no "section" argument, so the section is set afterwards
def add_hint(key, text, section):
    hint = shared.OptionHTML(text)
    hint.section = section
    shared.opts.add_option(key, hint)


def on_ui_settings():
    section = ("prompt_colors", "Prompt Colors")

    # the words that get the "keyword" color, separated by commas
    shared.opts.add_option(
        "prompt_colors_keywords",
        shared.OptionInfo(KEYWORDS, "Keywords  (separated by commas)", section=section),
    )

    for name, label, color in COLORS:
        shared.opts.add_option(
            "prompt_colors_" + name,
            shared.OptionInfo(color, label, section=section),
        )

        # the wildcards are filled in by the extension Dynamic Prompts, so a hint stands right of the field
        if name == "wildcard":
            add_hint("prompt_colors_wildcard_hint", 'Wildcards needs extension "sd-dynamic-prompts-neo"', section)

    # how many tokens one block has (75 is the size of CLIP, only change it for tests)
    # 0 or an empty field switches the lines between the chunks off
    shared.opts.add_option(
        "prompt_colors_chunk_size",
        shared.OptionInfo(75, "Chunk block token count  (0=off, default 75)", section=section),
    )

    shared.opts.add_option(
        "prompt_colors_chunk_line_color",
        shared.OptionInfo("#ff9900", "Chunk block line color  (default #ff9900)", section=section),
    )

    # the bracket pair at the cursor: the color of its background and frame
    # (an empty or invalid color switches the highlight off)
    shared.opts.add_option(
        "prompt_colors_pair_highlight_color",
        shared.OptionInfo("#ffffff", "Bracket pair highlight color  (default #ffffff)", section=section),
    )

    # how often the prompt fields are checked for text that a program changed
    # (paste, autocomplete)
    shared.opts.add_option(
        "prompt_colors_timer",
        shared.OptionInfo(500, "Color response delay in ms  (-1=off, default 500ms)", section=section),
    )

    # the popup with tag, category, posts and aliases when the mouse rests on a word
    # (the tag file is the one chosen in the TagComplete settings)
    # this is the time the mouse must rest on the word, in milliseconds
    # -1 or an empty field = no popup (0 = at once)
    # (gr.Number is set by hand, so that the lowest value can be -1 and the arrow buttons change it by 1)
    shared.opts.add_option(
        "prompt_colors_tag_delay",
        shared.OptionInfo(500, "Tag word popup delay in ms  (-1=off, default 500ms)", gr.Number, {"step": 1, "minimum": -1, "precision": 0}, section=section),
    )

    # the hint about the TagComplete extension (right of the popup delay field, see style.css)
    add_hint("prompt_colors_tagcomplete_hint", "Tag word popup needs extension 'sd-webui-tagcomplete-neo'", section)

    # last line: the general hint text
    add_hint("prompt_colors_color_hint", "In general an empty, invalid or negative value disables that function", section)


script_callbacks.on_ui_settings(on_ui_settings)
