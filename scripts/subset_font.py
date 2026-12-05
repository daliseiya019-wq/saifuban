"""財布番の見せ場用書体を、アプリで使う文字だけに絞って woff2 にする。

使い方: python subset_font.py <元の書体.otf> <出力.woff2> <文字を集めるファイル>...
"""
import sys

from fontTools import subset


def collect_chars(paths):
    chars = set()
    for path in paths:
        with open(path, encoding="utf-8") as f:
            chars.update(f.read())
    # 数字・英字・記号（金額や % の表示）と、ひらがな・カタカナはすべて入れておく（文言を少し変えても困らないように）
    chars.update(chr(c) for c in range(0x20, 0x7F))
    chars.update(chr(c) for c in range(0x3040, 0x30FF + 1))
    chars.update("、。・ー！？（）「」／＋％円万")
    return "".join(sorted(c for c in chars if c.isprintable()))


def main():
    source, output, *text_files = sys.argv[1:]
    text = collect_chars(text_files)
    options = subset.Options()
    options.flavor = "woff2"
    options.layout_features = ["*"]
    options.name_IDs = ["*"]  # 著作権・ライセンスの表記を残す
    options.notdef_outline = True
    font = subset.load_font(source, options)
    subsetter = subset.Subsetter(options)
    subsetter.populate(text=text)
    subsetter.subset(font)
    subset.save_font(font, output, options)
    print(f"{len(text)} chars")


if __name__ == "__main__":
    main()
