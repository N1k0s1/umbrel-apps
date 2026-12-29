// Find in page. Return goes to the next match, Shift and Return to the one before, Escape closes it.
import AppKit
import WebKit

@MainActor final class FindBar: NSVisualEffectView, NSSearchFieldDelegate {
  private let field = NSSearchField(), none = NSTextField(labelWithString: "Not found"), web: WKWebView

  init(web: WKWebView) {
    self.web = web
    super.init(frame: .zero)
    material = .popover; blendingMode = .withinWindow; state = .active; wantsLayer = true; layer?.cornerRadius = 12; isHidden = true
    field.placeholderString = "Find in page"; field.delegate = self; none.textColor = .secondaryLabelColor; none.isHidden = true
    let row = NSStackView(views: [none, field, button("chevron.up", "Previous", #selector(previous)), button("chevron.down", "Next", #selector(next)), button("xmark", "Close", #selector(close))])
    row.spacing = 8; row.edgeInsets = NSEdgeInsets(top: 8, left: 12, bottom: 8, right: 12); row.translatesAutoresizingMaskIntoConstraints = false
    addSubview(row)
    NSLayoutConstraint.activate([field.widthAnchor.constraint(equalToConstant: 200), row.topAnchor.constraint(equalTo: topAnchor), row.bottomAnchor.constraint(equalTo: bottomAnchor), row.leadingAnchor.constraint(equalTo: leadingAnchor), row.trailingAnchor.constraint(equalTo: trailingAnchor)])
  }
  required init?(coder: NSCoder) { nil }
  private func button(_ symbol: String, _ name: String, _ action: Selector) -> NSButton {
    let b = NSButton(image: NSImage(systemSymbolName: symbol, accessibilityDescription: name)!, target: self, action: action); b.isBordered = false; b.toolTip = name; return b
  }

  func open() { isHidden = false; window?.makeFirstResponder(field); field.selectText(nil) }
  @objc func close() { isHidden = true; none.isHidden = true; window?.makeFirstResponder(web) }
  @objc func next() { look(back: false) }
  @objc func previous() { look(back: true) }
  private func look(back: Bool) {
    guard !field.stringValue.isEmpty else { none.isHidden = true; return open() }
    let how = WKFindConfiguration(); how.backwards = back; how.wraps = true; how.caseSensitive = false
    web.find(field.stringValue, configuration: how) { [weak self] r in self?.none.isHidden = r.matchFound }
  }
  func controlTextDidChange(_ note: Notification) { if field.stringValue.isEmpty { none.isHidden = true } else { look(back: false) } }
  func control(_ control: NSControl, textView: NSTextView, doCommandBy action: Selector) -> Bool {
    switch action {
    case #selector(insertNewline): look(back: NSApp.currentEvent?.modifierFlags.contains(.shift) == true); return true
    case #selector(cancelOperation): close(); return true
    default: return false
    }
  }
}
