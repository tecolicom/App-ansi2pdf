---
title: ANSI2PDF
section: 1
header: User Commands
footer: ansi2pdf 0.3.2
---

# NAME

ansi2pdf - render terminal output with ANSI sequences to PDF

# SYNOPSIS

**ansi2pdf** [*options*] [*file* ...] **>** *out.pdf*

*command* **|** **ansi2pdf** [*options*] **-o** *out.pdf*

# DESCRIPTION

**ansi2pdf** reads the output of a command, as it would be shown on a
terminal, and prints it to a PDF file.  The input is the files given,
or the standard input when none is given; a file named **-** is the
standard input as well.  Colors, bold, faint, italic,
underlines of every style and color, reverse video, strikethrough and
overline are kept.  Box drawing characters are drawn as lines, and block
elements (U+2580 to U+259F) as filled rectangles, so that tables and
borders are connected on paper.

The input is interpreted by a terminal emulator (xterm.js, the engine of
the Visual Studio Code terminal), so cursor movement, erasing to the end
of the line with a background color (**ESC [ K**), wide characters and
line wrapping come out as they do on a terminal.

By default, two logical pages of 60 lines are printed side by side on a
landscape A4 sheet, each with a border.

The font size is decided by the number of lines on a page, as when text
is printed on a printer.  The terminal is run with the number of columns
that fit the width of a logical page, and longer lines wrap as they do
on a terminal.  The length of the lines in the input does not change
the font size.

The number of lines (**--lines**), the number of columns (**--width**)
and the font size (**--font-size**) depend on each other, as the shape
of a character is fixed.  The ones that are given are kept, and the
others follow them to fill the page:

    --lines             the font size for the lines, and the columns that fit
    --width             the font size for the columns, and the lines that fit
    --lines and --width the font size for both to fit
    --font-size         the lines and the columns that fit

When none of them is given, a page has 60 lines.

A form feed (**^L**) starts a new page.  Consecutive form feeds make a
blank page.  Clearing the screen (**ESC [ 2 J**, as by **clear**(1))
also starts a new page, keeping what was on the screen before it.
Clearing the scrollback (**ESC [ 3 J**) is ignored.

Images are drawn from the Unicode placeholders of the kitty graphics
protocol, as **Text::ANSI::Image** makes them for **mdee**(1) on paper:
each cell of an image is U+10EEEE with its row and column as combining
characters and the id of the image as its color.  The file is not in the
cells: a private OSC before them, which terminals ignore, tells the file
of an id and its size in cells:

    ESC ] 7771 ; i=ID,c=COLS,r=ROWS ; FILE ESC \

The image is fit into its cells keeping its shape, and a part of the
rows draws that part of the image.  PNG and JPEG files are drawn; the
cells of an image whose file is not known or cannot be read are left
empty.  The widths of characters are those of Unicode 11: emoji are
two columns wide, as **ansicolumn**(1) counts them.

The text is put in the PDF line by line, which is the order a viewer
selects and copies it in.  Text laid out in panes, as by **nup**(1),
is put pane by pane instead, when the start of each pane is marked by
a private OSC, as **ansicolumn --pane-osc** does:

    ESC ] 7772 ; ESC \

A pane is from its mark to the next mark on the same line, and down
to the next line with marks.  Then the text of a pane is selected as
a whole.

Files are read in order and concatenated.  Without files, the standard
input is read.  The PDF is written to the standard output, or to the
file given by **--output**; it is not written to a terminal.

# OPTIONS

**-o**, **--output** *FILE*
:   Write the PDF to *FILE*, and print a summary of the layout to the
    standard error.

**-C**, **--pane** *C*[**,***R*]
:   Arrange logical pages on a sheet in *C* columns and *R* rows.
    **-C 2** prints two pages side by side, and **-C 2,2** prints four
    pages in two columns and two rows.  The number of columns cannot be
    omitted.  Default is **2**.

**-L**, **--landscape**
:   Use the paper in landscape orientation.

**-P**, **--portrait**
:   Use the paper in portrait orientation.  Without **-L** or **-P**,
    the paper is landscape when **-C** has more columns than rows.
    When both are given, the last one is used.  An orientation given
    with the paper name (**-p a4p**) counts as well.

**-p**, **--paper** *NAME*
:   Paper size: **a3**, **a4**, **a5**, **b4**, **b5**, **letter** or
    **legal**.  Default is **a4**.  The letter **p** or **l** after the
    name gives the orientation as well: **a4p** is A4 in portrait and
    **a4l** is A4 in landscape, the same as **-p a4 -P** and
    **-p a4 -L**.  A hyphen may be put before the letter, as
    **letter-l**.

    The margin in millimeters may follow them after **:m**, the same
    as **-m**: **a4p:m10** is A4 in portrait with a margin of 10 mm,
    and **a4:m0** is A4 without a margin.  This lets a program give
    how to use the paper in one word, as **nup -T a4p:m10**.

    The shape of a display, *W***x***H*, makes a sheet of that shape,
    to be shown on the whole screen: **16x9**, **16x10** and **4x3**,
    or the size in pixels as **1920x1080**, which is the same as
    **16x9**.  The long side is that of A4, so that the margin and the
    font size are as on A4.  The orientation is that of the numbers,
    and the margin may follow, as **16x9:m0**.

**-l**, **--lines** *N*
:   Number of lines on a logical page.  The font size is chosen to fit
    them.  Default is **60**, or as many lines as fit the page when
    **--width** or **--font-size** is given.

**-w**, **--width** *N*
:   Run the terminal with *N* columns.  Lines longer than that wrap.
    The font size is chosen for *N* columns to fill the width of the
    page, unless **--lines** makes it smaller.  Default is as many
    columns as fit the page.

**-B**, **--border**, **--no-border**
:   Draw a border around each logical page.  The border has the size of
    the logical page, as in n-up printing by a printer driver.  Default
    is on.

**-H**, **--header**
:   Print a header above each logical page, with the title and the page
    number.

**-t**, **--title** *TEXT*
:   Title in the header.  Default is the file name when one file is
    given.

**--gap** *MM*
:   Space between logical pages in millimeters.  Default is **6**.

**-m**, **--margin** *MM*
:   Margin of the sheet in millimeters.  Default is **5**.  A margin
    given with the paper name (**-p a4:m10**) counts as well, and the
    last one is used.

**-s**, **--font-size** *PT*
:   Font size in points.  The page has as many lines and columns as fit
    it, unless they are given.

**--line-height** *R*
:   Line height relative to the font size.  Default is **1.2**.

**--font** *FILE*
:   TrueType or OpenType font file.  Default is BIZ UDGothic.

**--bold-font** *FILE*
:   Font file for bold text.  Default is BIZ UDGothic Bold, when
    **--font** is not given.

**--fallback-font** *FILE*
:   Font file for characters that the main font does not have.  It can
    be repeated, and the fonts are tried in order before the default
    ones described in FONTS.

**--geometry**
:   Print the number of columns and lines of a logical page for the
    given options, as "*COLS* *LINES*", and exit without reading the
    input.  A program that formats text for the page, such as
    **nup**(1), uses it to know the size to format for.

**-h**, **--help**
:   Show a summary of the options.

**--version**
:   Show the version.

# FONTS

The font must be monospaced, with half-width characters of half the
width of full-width characters.  The default is BIZ UDGothic, which
covers Japanese, and is available from Google Fonts under the SIL Open
Font License.  **BIZUDGothic-Regular.ttf** and **BIZUDGothic-Bold.ttf**
are looked for in these directories:

    ~/Library/Fonts
    /Library/Fonts
    /usr/share/fonts/truetype
    /usr/local/share/fonts

With Homebrew, **brew install --cask font-biz-udgothic** installs them.
When they are not found and **--font** is not given, Menlo or DejaVu
Sans Mono is used in their place, so that the command works without
them.  These fonts do not have Japanese.

Other fonts can be given by **--font** and **--bold-font**.  Only the
glyphs used are embedded in the PDF.

Characters that the main font does not have are drawn with a fallback
font: those given by **--fallback-font**, then Noto Sans Mono
(**NotoSansMono-Regular.ttf** or its variable font, in the directories
above), Menlo (**/System/Library/Fonts/Menlo.ttc**) and DejaVu Sans Mono
(**/usr/share/fonts/truetype/dejavu/DejaVuSansMono.ttf**), whichever are
found.  A glyph wider than a cell is narrowed to fit.  Characters that
no font has are reported on the standard error, and are left blank.

# EXAMPLES

Print a colored diff:

    git diff --color | ansi2pdf -o diff.pdf

Print the result of a search with the matches highlighted:

    greple --color=always pattern *.c | ansi2pdf -o found.pdf

Print short lines in six columns on a sheet:

    seq 1000 | ansi2pdf -C 6 -o numbers.pdf

Print one page on each landscape sheet:

    some-command | ansi2pdf -LC1 -o slide.pdf

Print a man page with a header, without borders:

    man -P cat ls | ansi2pdf -H -t ls --no-border -o ls.pdf

# INSTALLATION

With Homebrew:

    brew install tecolicom/tap/app-ansi2pdf

From GitHub, with Node.js 20.16 or later:

    npm install -g github:tecolicom/App-ansi2pdf

The default font, BIZ UDGothic, is installed by:

    brew install --cask font-biz-udgothic

or from https://fonts.google.com/specimen/BIZ+UDGothic into one of the
directories in FONTS.

When **man ansi2pdf** does not find this manual after installing with
npm, add **$(npm prefix -g)/share/man** to **MANPATH**.

# LIMITATIONS

Output that redraws the whole screen is interpreted on a terminal of 24
lines, and may differ from what was seen on the real terminal.

Italic is drawn by slanting the regular font.  Rapid blink (**ESC [ 6 m**)
is ignored.  Images other than the placeholders above (SIXEL, iTerm2
inline images) are not supported.

The default foreground and background are black on white paper.
Colors of the 16-color palette are those of xterm.js, so white text
may be hard to read on paper.

# COMPATIBILITY

The version is before 1.0.  Options, defaults and the output may change
in ways that are not compatible with earlier versions, until version
1.0 is released.

# SEE ALSO

**ansicolumn**(1), **ansifold**(1), **nup**(1), **greple**(1)

# AUTHOR

Kazumasa Utashiro

# LICENSE

MIT License.
