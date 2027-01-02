import SwiftUI

/// The reply waiting under an email. It is only words: sending it goes through the form, like any other.
struct Waiting: View {
  @Environment(Sauron.self) private var app; @Environment(\.paint) private var p
  let ref: Int, use: (String) -> Void
  @State private var d: J = .none; @State private var body_ = ""; @State private var wish = ""; @State private var busy = false
  private var voice: String { let v = d.voice.str; return v.isEmpty || v == "ask" ? "Draft" : "Draft by \(v.prefix(1).uppercased() + v.dropFirst())" }
  private var gaps: [String] { var seen: [String] = []; for m in body_.matches(of: /\[[^\]\n]{1,80}\]/) { let s = String(m.output); if !seen.contains(s) { seen.append(s) } }; return seen }
  var body: some View {
    VStack(alignment: .leading, spacing: 10) { if d.exists {
      if d.writing.on { Label("Writing a draft", systemImage: "sparkles").fontWeight(.semibold); Text("It usually takes a minute or two. You can leave this page.").soft() }
      else if d.state.str == "ready" {
        Label(voice, systemImage: "sparkles").fontWeight(.semibold); if let n = d.note.text { Text(n).soft() }
        TextField("Draft", text: $body_, axis: .vertical).textFieldStyle(.plain).lineLimit(3...30).fixedSize(horizontal: false, vertical: true).padding(14).background(RoundedRectangle(cornerRadius: 14).fill(p.lift)).accessibilityLabel("Draft")
        if !gaps.isEmpty { Text("To fill in: \(gaps.joined(separator: ", "))").font(.system(size: 13, weight: .semibold)) }
        Flow(gap: 7) { Button("Check and send") { use(body_) }.buttonStyle(Pill(main: true, small: true)); ForEach(["Shorter", "Warmer", "Say yes", "Say no"], id: \.self) { t in Button(t) { write(t) }.buttonStyle(.smallPill) }; Button("Bin draft") { Task { if await app.act("inbox/draft/bin", ["ref": ref], "Draft binned.") != nil { await look() } } }.buttonStyle(.smallPill) }
        asking("Write it again", "Tell it what to change")
      } else {
        Label(d.state.str == "none" ? "No draft" : "Want a draft?", systemImage: "sparkles").fontWeight(.semibold); if d.state.str == "none" { Text(d.note.text ?? "It did not look like it wants a reply.").soft() }
        asking("Write one", "What should it say? It can be empty")
      }
    } }.padding(d.exists ? 16 : 0).frame(maxWidth: .infinity, alignment: .leading).background { if d.exists { RoundedRectangle(cornerRadius: 20).fill(p.solid).overlay(RoundedRectangle(cornerRadius: 20).strokeBorder(p.hot.opacity(0.6))) } }
      .task(id: busy) { await look(); while d.writing.on, !Task.isCancelled { try? await Task.sleep(for: .seconds(6)); await look() } }
  }
  private func asking(_ go: String, _ hint: String) -> some View { HStack { TextField(hint, text: $wish).textFieldStyle(Field()).accessibilityLabel("What to change"); Button(go) { write(wish) }.buttonStyle(.smallPill) } }
  private func look() async { guard let j = try? await app.client.get("inbox/draft", ["ref": String(ref)]) else { return }; if j.at != d.at || j.state != d.state { body_ = j["body"].str }; d = j }
  private func write(_ w: String) { Task { do { d = try await app.client.post("inbox/draft/write", ["ref": ref, "wish": w]); wish = ""; busy.toggle() } catch { app.fail(error) } } }
}

/// Whether drafts are written, in whose voice for each account, and what to leave alone.
struct DraftsForm: View {
  @Environment(Sauron.self) private var app; @State private var on = false; @State private var leave = ""; @State private var all: [Row] = []; @State private var ready = false
  struct Row: Identifiable { let id: String; var on: Bool; var voice: String; var wish: String }
  var body: some View {
    Ask(title: "Drafts", ready: ready) { await app.act("inbox/drafts", ["on": on, "leave": leave, "accounts": all.map { ["name": $0.id, "on": $0.on, "voice": $0.voice, "wish": $0.wish] as [String: Any] }], on ? "Saved. New drafts arrive within a few minutes." : "Drafts are off.") != nil } content: {
      Section { Toggle("Write drafts for me", isOn: $on) } footer: { Text("A reply waits under each email in Primary that wants one. Nothing is sent unless you send it.") }
      ForEach($all) { $r in Section(r.id) { Toggle("Drafts for \(r.id)", isOn: $r.on); TextField("Voice", text: $r.voice).autocorrectionDisabled(); TextField("Always do this, such as offering a call", text: $r.wish, axis: .vertical) } }
      Section("Leave emails with these words to me") { TextField("custody, medical", text: $leave) }
    }.task { guard let s = try? await app.client.get("inbox/drafts") else { return }; on = s["on"].on; leave = s.leave.str; all = s.accounts.list.map { Row(id: $0.name.str, on: $0["on"].on, voice: $0.voice.str, wish: $0.wish.str) }; ready = true }
  }
}

/// How Ask answers, and what it may offer to do.
struct AskOptions: View {
  @Environment(Sauron.self) private var app; @State private var about = ""; @State private var length = "normal"; @State private var model = "quick"; @State private var starters = ""; @State private var off: Set<String> = []; @State private var kinds: [String] = []; let then: (String) -> Void
  static let may = ["owed": "Who owes what", "split": "Split a payment", "paid": "Mark as paid back", "category": "File a payment", "reminder": "Add a reminder", "change": "Tick off or move a reminder", "note": "Note about a person", "detail": "Fact about a person", "event": "Something that happened", "training": "Log training", "journal": "Add to the journal", "page": "New note", "draft": "Draft a reply", "email": "Start an email", "invite": "Start a calendar event", "goal": "New goal", "progress": "Move a goal along", "touch": "Keep in touch", "budget": "Set a budget", "link": "Keep a link", "alarm": "Alarm on the iPhone", "time": "Change a time at home for one day", "wake": "Change the usual morning", "home": "Lights and things at home", "play": "Play music at home"]
  var body: some View {
    Ask(title: "Options for Ask", ready: !kinds.isEmpty) { guard await app.act("ask/options", ["about": about, "length": length, "model": model, "starters": starters.components(separatedBy: "\n"), "off": Array(off)], "Saved.") != nil else { return false }; then(model); return true } content: {
      Section("What it should know, and how to answer") { TextField("I am learning to wing foil. Be blunt.", text: $about, axis: .vertical).lineLimit(3...10) }
      Section { Picker("Answers", selection: $length) { Text("Short").tag("short"); Text("Normal").tag("normal"); Text("Full").tag("long") }; Picker("Start with", selection: $model) { Text("Quick").tag("quick"); Text("Deeper").tag("deeper") } }
      Section("Your own questions, one a line") { TextField("What is on this week?", text: $starters, axis: .vertical).lineLimit(2...10) }
      Section { ForEach(kinds, id: \.self) { k in Toggle(Self.may[k] ?? k, isOn: Binding { !off.contains(k) } set: { if $0 { off.remove(k) } else { off.insert(k) } }) } } header: { Text("What it may offer to do") } footer: { Text("It only offers. Nothing happens until you tap.") }
    }.task { guard let o = try? await app.client.get("ask/options") else { return }; about = o.about.str; length = o.length.text ?? "normal"; model = o.model.text ?? "quick"; starters = o.starters.list.map(\.str).joined(separator: "\n"); off = Set(o.off.list.map(\.str)); kinds = o.kinds.list.map(\.str) }
  }
}
