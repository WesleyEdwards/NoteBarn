import {syntaxTree} from "@codemirror/language"
import type {Range} from "@codemirror/state"
import {Decoration, EditorView, ViewPlugin, WidgetType, type DecorationSet, type ViewUpdate} from "@codemirror/view"
import type {SyntaxNode} from "@lezer/common"
import {isNoteLink, parseWikilink} from "@notebarn/shared/paths"
import {wikilinkLabel} from "./wikilinks"

/**
 * Returns an extension that renders markdown in place, like Obsidian's Live Preview: syntax marks are hidden, links,
 * checkboxes and bullets are drawn, and the lines the cursor is on show their plain markdown for editing.
 *
 * @param onOpenLink called with the inside of a `[[link]]` when it's clicked.
 */
export function livePreview(onOpenLink: (inner: string) => void) {
  return ViewPlugin.fromClass(
    class {
      decorations: DecorationSet
      constructor(view: EditorView) {
        this.decorations = decorate(view, onOpenLink)
      }
      update(u: ViewUpdate) {
        if (u.docChanged || u.viewportChanged || u.selectionSet || u.focusChanged || syntaxTree(u.state) !== syntaxTree(u.startState)) {
          this.decorations = decorate(u.view, onOpenLink)
        }
      }
    },
    {
      decorations: (p) => p.decorations,
      eventHandlers: {
        // Claude: a rendered markdown link is plain text to the editor, so opening it on click is done here.
        mousedown(event) {
          const link = (event.target as HTMLElement).closest<HTMLElement>("[data-href]")
          if (!link || event.button !== 0) return false
          event.preventDefault()
          window.open(link.dataset.href, "_blank", "noopener")
          return true
        }
      }
    }
  )
}

const hide = Decoration.replace({})
const BULLETS = new Set(["-", "*", "+"])

function decorate(view: EditorView, onOpenLink: (inner: string) => void): DecorationSet {
  const {state} = view
  const decos: Range<Decoration>[] = []
  const hideRange = (from: number, to: number) => from < to && decos.push(hide.range(from, to))
  // Lines the cursor or selection touches show their markdown. Without focus, everything is rendered.
  const revealed = (from: number, to: number) => {
    if (!view.hasFocus) return false
    const start = state.doc.lineAt(from).from
    const end = state.doc.lineAt(to).to
    return state.selection.ranges.some((r) => r.from <= end && r.to >= start)
  }
  const eachLine = (from: number, to: number, cls: string) => {
    for (let pos = from; pos <= to; ) {
      const line = state.doc.lineAt(pos)
      decos.push(Decoration.line({class: cls}).range(line.from))
      pos = line.to + 1
    }
  }

  for (const {from, to} of view.visibleRanges) {
    syntaxTree(state).iterate({
      from,
      to,
      enter(ref) {
        const node = ref.node
        switch (ref.name) {
          case "FencedCode": {
            eachLine(node.from, node.to, "cm-lp-codeblock")
            if (!revealed(node.from, node.to)) {
              const first = state.doc.lineAt(node.from)
              hideRange(first.from, first.to)
              const marks = node.getChildren("CodeMark")
              if (marks.length > 1) {
                const last = state.doc.lineAt(marks[marks.length - 1].from)
                hideRange(last.from, last.to)
              }
            }
            return false
          }
          case "CodeBlock":
          case "Frontmatter":
            return false
          case "Blockquote":
            eachLine(node.from, node.to, "cm-lp-quote")
            return
        }
        if (revealed(node.from, node.to)) return
        const after = (pos: number) => (state.sliceDoc(pos, pos + 1) === " " ? pos + 1 : pos)
        switch (ref.name) {
          case "HeaderMark":
            if (!node.parent?.name.startsWith("ATXHeading")) return
            hideRange(node.from, node.from === node.parent.from ? after(node.to) : node.to)
            return
          case "EmphasisMark":
          case "StrikethroughMark":
            hideRange(node.from, node.to)
            return
          case "CodeMark":
            if (node.parent?.name === "InlineCode") hideRange(node.from, node.to)
            return
          case "QuoteMark":
            hideRange(node.from, after(node.to))
            return
          case "HorizontalRule":
            decos.push(Decoration.replace({widget: new RuleWidget()}).range(node.from, node.to))
            return
          case "ListMark":
            if (node.nextSibling?.name === "Task") hideRange(node.from, after(node.to))
            else if (BULLETS.has(state.sliceDoc(node.from, node.to)))
              decos.push(Decoration.replace({widget: new BulletWidget()}).range(node.from, node.to))
            return
          case "TaskMarker": {
            const checked = state.sliceDoc(node.from + 1, node.from + 2) !== " "
            decos.push(Decoration.replace({widget: new CheckboxWidget(checked)}).range(node.from, node.to))
            if (checked && node.parent) decos.push(Decoration.mark({class: "cm-lp-done"}).range(node.to, node.parent.to))
            return
          }
          case "Link": {
            // Claude: `[text]` with no URL is how lezer reads half of a `[[wikilink]]`; those are handled below.
            const url = node.getChild("URL")
            const marks = node.getChildren("LinkMark")
            if (!url || marks.length < 2) return
            hideRange(node.from, marks[0].to)
            hideRange(marks[1].from, node.to)
            const href = state.sliceDoc(url.from, url.to)
            decos.push(Decoration.mark({attributes: {"data-href": href, class: "cm-lp-link"}}).range(marks[0].to, marks[1].from))
            return
          }
        }
      }
    })

    // Wikilinks aren't in the syntax tree, so they're found line by line.
    for (let pos = from; pos <= to; ) {
      const line = state.doc.lineAt(pos)
      pos = line.to + 1
      if (revealed(line.from, line.to)) continue
      for (const m of line.text.matchAll(/(!?)\[\[([^\]\n]+?)\]\]/g)) {
        const start = line.from + (m.index ?? 0)
        const end = start + m[0].length
        if (inCode(view, start)) continue
        const link = parseWikilink(m[2])
        const embed = m[1] === "!"
        // An attachment's embed is drawn under the line by the editor, so its markdown just goes away.
        if (embed && !isNoteLink(link.target)) hideRange(start, end)
        else {
          const label = (embed ? "↪ " : "") + wikilinkLabel(link)
          decos.push(Decoration.replace({widget: new WikilinkWidget(label, m[2], onOpenLink)}).range(start, end))
        }
      }
    }
  }
  return Decoration.set(decos, true)
}

function inCode(view: EditorView, pos: number): boolean {
  for (let node: SyntaxNode | null = syntaxTree(view.state).resolveInner(pos, 1); node; node = node.parent) {
    if (/Code|Frontmatter/.test(node.name)) return true
  }
  return false
}

class WikilinkWidget extends WidgetType {
  constructor(
    readonly label: string,
    readonly inner: string,
    private readonly open: (inner: string) => void
  ) {
    super()
  }
  eq(other: WikilinkWidget) {
    return other.label === this.label && other.inner === this.inner
  }
  toDOM() {
    const a = document.createElement("a")
    a.className = "cm-lp-wikilink"
    a.textContent = this.label
    a.href = "#"
    a.addEventListener("mousedown", (e) => e.preventDefault())
    a.addEventListener("click", (e) => {
      e.preventDefault()
      this.open(this.inner)
    })
    return a
  }
}

class CheckboxWidget extends WidgetType {
  constructor(readonly checked: boolean) {
    super()
  }
  eq(other: CheckboxWidget) {
    return other.checked === this.checked
  }
  toDOM(view: EditorView) {
    const box = document.createElement("input")
    box.type = "checkbox"
    box.className = "cm-lp-checkbox"
    box.checked = this.checked
    box.addEventListener("mousedown", (e) => e.preventDefault())
    box.addEventListener("click", (e) => {
      e.preventDefault()
      // The widget stands in for `[ ]`, so the tick goes one character in.
      const at = view.posAtDOM(box) + 1
      view.dispatch({changes: {from: at, to: at + 1, insert: this.checked ? " " : "x"}, userEvent: "input"})
    })
    return box
  }
}

class BulletWidget extends WidgetType {
  eq() {
    return true
  }
  toDOM() {
    const span = document.createElement("span")
    span.className = "cm-lp-bullet"
    span.textContent = "•"
    return span
  }
}

class RuleWidget extends WidgetType {
  eq() {
    return true
  }
  toDOM() {
    const span = document.createElement("span")
    span.className = "cm-lp-rule"
    return span
  }
}
