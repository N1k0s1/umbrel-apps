import SwiftUI

/// Saves by itself a moment after typing stops, and keeps a copy on the device until the server has it.
@MainActor @Observable final class Keeper {
  var body = "" { didSet { if body != oldValue, ready { typed() } } }
  var title = "" { didSet { if title != oldValue, ready { typed() } } }
  private(set) var state = ""; private(set) var clash: J?
  @ObservationIgnored var ready = false; @ObservationIgnored private var rev = ""; @ObservationIgnored private var timer: Task<Void, Never>?; @ObservationIgnored private var sending = false; @ObservationIgnored private var again = false
  @ObservationIgnored private let pen = UUID().uuidString; @ObservationIgnored private var key = ""; @ObservationIgnored var send: ((Keeper, String, String) async throws -> J)?
  func begin(_ key: String, body: String, title: String = "", rev: String) {
    ready = false; self.key = "unsaved:" + key; self.rev = rev; self.body = body; self.title = title; state = ""; clash = nil
    if let d = UserDefaults.standard.dictionary(forKey: self.key) as? [String: String], let b = d["body"], b != body || (d["title"] ?? "") != title { self.rev = d["rev"] ?? rev; self.body = b; self.title = d["title"] ?? title; ready = true; typed() }
    ready = true
  }
  /// Puts words in without saving them, until something is typed.
  func offer(_ words: String) { ready = false; body = words; ready = true }
  private func typed() { UserDefaults.standard.set(["body": body, "title": title, "rev": rev], forKey: key); state = "Saving"; timer?.cancel(); timer = Task { try? await Task.sleep(for: .milliseconds(900)); if !Task.isCancelled { await save() } } }
  func flush() { if state == "Saving" || state.hasPrefix("Not") { timer?.cancel(); Task { await save() } } }
  private func save() async {
    guard !sending, clash == nil, let send else { again = true; return }; sending = true; let b = body, t = title
    do { let r = try await send(self, rev, pen); if r.clash.on { clash = r; state = "" } else { rev = r.rev.text ?? rev; if b == body && t == title { UserDefaults.standard.removeObject(forKey: key); state = "Saved" } else { again = true } } } catch { state = "Not saved yet. Your words are kept on this device."; timer = Task { try? await Task.sleep(for: .seconds(8)); if !Task.isCancelled { await save() } } }
    sending = false; if again { again = false; if clash == nil { await save() } }
  }
  func settle(both: Bool) { guard let c = clash else { return }; clash = nil; rev = c.rev.str; if both { body = c.body.str + "\n\n" + body; typed() } else { ready = false; body = c.body.str; if c.title.exists { title = c.title.str }; ready = true; UserDefaults.standard.removeObject(forKey: key); state = "Saved" } }
}

struct JournalView: View {
  @Environment(Sauron.self) private var app; @Environment(\.paint) private var p; @Environment(\.wide) private var wide; let day: String?
  @State private var on = ""; @State private var keep = Keeper(); @State private var tags: [J] = []; @State private var facts: J = .none; @State private var past: [J] = []; @State private var picking = false; @State private var busy = true; @State private var names: [J] = []; @State private var q = ""; @State private var found: [J] = []; @State private var mark: TextSelection?; @FocusState private var typing: Bool
  var body: some View {
    let today = Day.today
    Sheet(title: on.isEmpty ? "Journal" : Day.long(on), under: Day.ago(Day.read(on)), most: 1100, side: {
      HStack { Button("Day before", systemImage: "chevron.left") { move(-1) }.labelStyle(.iconOnly).buttonStyle(.pill); Button("Day") { picking = true }.buttonStyle(.pill).popover(isPresented: $picking) { DatePicker("Day", selection: Binding { Day.read(on) ?? .now } set: { on = Day.write($0); picking = false }, in: ...Date.now, displayedComponents: .date).datePickerStyle(.graphical).labelsHidden().padding().frame(width: 320, height: 340).presentationCompactAdaptation(.popover) }; Button("Day after", systemImage: "chevron.right") { move(1) }.labelStyle(.iconOnly).buttonStyle(.pill).disabled(on >= today) }
    }) {
      Row {
        VStack(alignment: .leading, spacing: 10) {
          ZStack(alignment: .topLeading) { if keep.body.isEmpty { Text(on == today ? "What happened today? Type @ to tag somebody." : "What happened? Type @ to tag somebody.").foregroundStyle(p.soft).padding(.top, 8).padding(.leading, 5).allowsHitTesting(false) }; TextEditor(text: $keep.body, selection: $mark).scrollContentBackground(.hidden).font(.system(size: 16)).lineSpacing(4).focused($typing).frame(minHeight: 260).disabled(busy).onChange(of: keep.body) { offer() }.accessibilityLabel("Journal entry") }
          if !names.isEmpty { ScrollView(.horizontal) { HStack { ForEach(names, id: \.self) { n in Button { choose(n) } label: { HStack(spacing: 6) { Face(id: n.id.int, name: n.name.str, size: 24); Text(n.name.str) } }.buttonStyle(.smallPill) } } }.scrollIndicators(.hidden) }
          if let c = keep.clash { VStack(alignment: .leading) { Text("This was also changed somewhere else."); HStack { Button("Keep both") { keep.settle(both: true) }.buttonStyle(.main); Button("Use the other one") { keep.settle(both: false) }.buttonStyle(.pill) } }.padding(12).background(RoundedRectangle(cornerRadius: 14).fill(p.lift)).id(c) }
          HStack { if keep.body.isEmpty && !busy { Button("Follow the outline", systemImage: "list.bullet") { Task { await outline() } }.buttonStyle(.pill) }; Flow { ForEach(tags.filter { keep.body.contains("@" + $0["as"].str) }, id: \.self) { t in Button(t["as"].str) { if let i = t.id.int { app.open(.person(i)) } }.buttonStyle(.smallPill) } }; Spacer(); Text(keep.state).soft() }
        }.padding(18).frame(maxWidth: .infinity, alignment: .topLeading).panel()
        FactsCard(f: facts, today: on == today).frame(maxWidth: wide ? 340 : .infinity)
      }
      if !past.isEmpty { Heading("On this day"); VStack(spacing: 0) { Lines(past) { r in Button { on = r.day.str } label: { VStack(alignment: .leading, spacing: 2) { Text("\(r.day.str.prefix(4)), \(plural(r.years.int ?? 0, "year")) ago").fontWeight(.semibold); Text(pastText(r)).soft().lineLimit(4).multilineTextAlignment(.leading) } }.buttonStyle(.quiet) } }.padding(.horizontal, 16).panel() }
      Box("Search your journal", text: $q).task(id: q) { try? await Task.sleep(for: .milliseconds(250)); guard !Task.isCancelled else { return }; found = q.isEmpty ? [] : (try? await app.client.get("journal/find", ["q": q]))?.list ?? [] }
      ForEach(found, id: \.self) { f in Button { on = f.day.str; q = "" } label: { VStack(alignment: .leading) { Text(Day.short(f.day.str)).fontWeight(.semibold); Text(marked(f.snippet.str)).soft().lineLimit(2).multilineTextAlignment(.leading) }.frame(maxWidth: .infinity, alignment: .leading).padding(14).panel(16) }.buttonStyle(.quiet) }
    }
    .toolbar { Done { typing = false } }
    .onAppear { if on.isEmpty { on = day ?? Day.today } }.onDisappear { keep.flush() }.task(id: on) { if !on.isEmpty { await open(on) } }.onChange(of: app.outline) { _, w in if w, !busy { Task { await outline() } } }
  }
  private func move(_ n: Int) { keep.flush(); on = Day.add(on, n) }
  private func open(_ d: String) async {
    busy = true; facts = .none; past = []; names = []
    let j = (try? await app.client.get("journal", ["day": d])) ?? .none; guard d == on else { return }; tags = j.people.list
    keep.send = { k, rev, pen in try await app.client.post("journal", ["day": d, "body": k.body, "rev": rev, "pen": pen, "people": tags.filter { k.body.contains("@" + $0["as"].str) }.compactMap { t in t.id.int.map { ["id": $0, "as": t["as"].str] } }]) }
    // Prompts nobody answered are not worth reading again once the day is over.
    var words = j.body.str; if d != Day.today, words.range(of: #"(?m)^- .{2,80}:[ \t]*$"#, options: .regularExpression) != nil, let asks = (try? await app.client.get("daily"))?.outline.list.map(\.str) { guard d == on else { return }; words = words.components(separatedBy: "\n").filter { l in !asks.contains { l.trimmingCharacters(in: .whitespaces) == "- \($0):" } }.joined(separator: "\n") }
    keep.begin("journal:\(d)", body: words, rev: j.rev.str); busy = false
    async let f = app.client.get("journal/facts", ["day": d]); async let b = app.client.get("journal/past", ["day": d]); facts = (try? await f) ?? .none; past = (try? await b)?.list ?? []
    if app.outline { await outline() }
  }
  /// Something to follow, with who and what the day already had. It is only saved once something is typed.
  private func outline() async {
    app.outline = false; guard keep.body.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else { return }
    let asks = (try? await app.client.get("daily"))?.outline.list.map(\.str) ?? ["Best part of today", "What I got done", "What was hard", "Something to remember", "Tomorrow\u{2019}s one thing"]
    let met = facts.people.list.filter { $0.name.exists }.prefix(4), had = facts.events.list.prefix(5).map(\.title.str); for m in met where !tags.contains(where: { $0.id == m.id }) { tags.append(J(["id": m.id.int ?? 0, "as": m.name.str])) }
    keep.offer(((had.isEmpty ? [] : ["- On today: " + had.joined(separator: ", ")]) + (met.isEmpty ? [] : ["- Talked to: " + met.map { "@" + $0.name.str }.joined(separator: ", ")]) + asks.map { "- \($0): " }).joined(separator: "\n")); typing = true
    // Ready to type after the first question.
    if let first = asks.first, let r = keep.body.range(of: "- \(first): ") { mark = TextSelection(insertionPoint: r.upperBound) }
  }
  private func offer() {
    guard let r = keep.body.range(of: "@[\\p{L}'\u{2019}-]+$", options: .regularExpression) else { names = []; return }; let w = String(keep.body[r].dropFirst())
    Task { let l = (try? await app.client.get("journal/people", ["q": w, "day": on]))?.list ?? []; if keep.body.hasSuffix("@" + w) { names = l } }
  }
  private func choose(_ n: J) { if let r = keep.body.range(of: "@[\\p{L}'\u{2019}-]+$", options: .regularExpression) { tags.append(J(["id": n.id.int ?? 0, "as": n.name.str])); keep.body.replaceSubrange(r, with: "@\(n.name.str) "); names = [] } }
}
func marked(_ s: String) -> AttributedString { var out = AttributedString(); for (i, part) in s.components(separatedBy: "**").enumerated() { var a = AttributedString(part); if i % 2 == 1 { a.font = .system(size: 14, weight: .bold) }; out += a }; return out }

struct FactsCard: View {
  @Environment(Sauron.self) private var app; let f: J, today: Bool
  var body: some View {
    let facts: [(String, String, String)] = [f.sleep.hours.num.map { ("moon", "Slept", hm($0 * 60)) }, f.steps.int.map { ("figure.walk", "Walked", "\($0.formatted()) steps") }, f.exercise.num.map { (Icon.training, "Exercised", hm($0)) }, f.coding.minutes.num.map { ("chevron.left.forwardslash.chevron.right", "Coded", hm($0)) }, f.screen.num.map { ("desktopcomputer", "On the Mac", hm($0)) }, f.spent.total.num.map { ("creditcard", "Spent", cash($0, f.spent.currency.str)) }, f.songs["count"].int.map { ("music.note", "Played", plural($0, "song")) }, f.places.list.isEmpty ? nil : ("mappin", "Places", f.places.list.map(\.str).joined(separator: ", ")), (f.photos.int ?? 0) > 0 ? ("photo", "Took", plural(f.photos.int!, "photo")) : nil].compactMap { $0 }
    Card("sun.max", today ? "Today" : "The day") {
      if f.events.list.isEmpty && f.people.list.isEmpty && facts.isEmpty { Text(today ? "Nothing has come in yet today." : "Nothing was collected for this day.").soft() }
      Lines(f.events.list, pad: 6) { e in Button { if let r = e.ref.int { app.open(.event(r)) } } label: { HStack(alignment: .firstTextBaseline) { Text(e.all_day.on ? "All day" : Day.time(e.at.date)).soft().frame(width: 62, alignment: .leading); Text(e.title.str).fontWeight(.medium).multilineTextAlignment(.leading) } }.buttonStyle(.quiet) }
      if !f.people.list.isEmpty { Text("Talked to").soft(); ForEach(f.people.list.prefix(6), id: \.self) { x in PersonLine(id: x.id.int, name: x.name.str, about: [(x.calls.int ?? 0) > 0 ? plural(x.calls.int!, "call") : nil, (x.messages.int ?? 0) > 0 ? plural(x.messages.int!, "message") : nil, (x.emails.int ?? 0) > 0 ? plural(x.emails.int!, "email") : nil].compactMap { $0 }.joined(separator: ", ")) } }
      ForEach(facts, id: \.1) { i, k, v in HStack(alignment: .firstTextBaseline) { Label(k, systemImage: i).soft().frame(width: 118, alignment: .leading); Text(v).font(.system(size: 14, weight: .semibold)) } }
    }
  }
}

struct NotesView: View {
  @Environment(Sauron.self) private var app; @Environment(\.paint) private var p; @State private var q = ""; @State private var asked = ""; @State private var folder = -1; @State private var apples: [J] = []
  var body: some View {
    let _ = apples // Read here, not only inside the page: what is read only there does not redraw it when it arrives first.
    Sheet(title: "Notes", most: 1000, side: { Button("New note", systemImage: "square.and.pencil") { app.open(.note(0)) }.buttonStyle(.main) }) {
      Box("Search notes", text: $q).task(id: q) { try? await Task.sleep(for: .milliseconds(250)); if !Task.isCancelled { asked = q } }
      // In a stack, because a task on what is inside it is thrown away each time that changes from waiting to showing.
      VStack(alignment: .leading, spacing: 16) { Load(path: "knowledge", query: ["q": asked.isEmpty ? nil : asked]) { d in
        // What is in Apple Notes sits among the rest, newest first. One already copied in shows once, as the copy.
        let has = (d.apple.int ?? 0) > 0, mine = d.notes.list.filter { folder < 0 || $0.folder.int == folder }, theirs = folder == -2 ? apples : folder == -1 ? apples.filter { !$0.copied.exists } : []
        if has || !d.folders.list.isEmpty { Filters(all: [(-1, "All")] + (has ? [(-2, "Apple Notes \(d.apple.int ?? 0)")] : []) + d.folders.list.map { ($0.id.int ?? 0, $0.name.str) }, on: $folder) }
        let all = folder == -2 ? theirs : mine.filter { $0.pinned.on } + (mine.filter { !$0.pinned.on } + theirs).sorted { ($0.updated_at.date ?? $0.at.date ?? .distantPast) > ($1.updated_at.date ?? $1.at.date ?? .distantPast) }
        if all.isEmpty { Empty(asked.isEmpty ? "Nothing written yet." : "Nothing found.").panel() } else { LazyVGrid(columns: [GridItem(.adaptive(minimum: 240), spacing: 14)], spacing: 14) { ForEach(all, id: \.self) { n in Button { if let r = n.ref.int { app.open(.apple(r)) } else if let i = n.id.int { app.open(.note(i)) } } label: { tile(n) }.buttonStyle(.quiet) } } }
      } }.task(id: "\(asked)#\(app.turn)") { for _ in 0..<3 { if let j = try? await app.client.get("knowledge/apple", ["q": asked]) { apples = j.notes.list; return }; if Task.isCancelled { return }; try? await Task.sleep(for: .seconds(1)) } }
    }
  }
  private func tile(_ n: J) -> some View {
    VStack(alignment: .leading, spacing: 6) {
      HStack { Text(n.title.text ?? "No title").font(.system(size: 16, weight: .semibold)).lineLimit(2).multilineTextAlignment(.leading); Spacer(); if n.pinned.on { Image(systemName: "pin.fill").foregroundStyle(p.hot) } }
      Text(n.kind.str == "list" ? plural(n.rows.int ?? 0, "row") : n.snippet.text?.replacingOccurrences(of: "**", with: "") ?? n.start.str.replacingOccurrences(of: n.title.str, with: "").trimmingCharacters(in: .whitespacesAndNewlines)).soft().lineLimit(4).multilineTextAlignment(.leading); Spacer(minLength: 0)
      Text((n.ref.exists ? "Apple Notes, " : "") + Day.ago(n.updated_at.date ?? n.at.date)).soft(12)
    }.padding(16).frame(maxWidth: .infinity, minHeight: 130, alignment: .topLeading).panel(18)
  }
}
struct NoteView: View {
  @Environment(Sauron.self) private var app; @Environment(\.paint) private var p; @Environment(\.dismiss) private var close; let id: Int
  @State private var keep = Keeper(); @State private var note: J = .none; @State private var key: Int?; @State private var busy = true; @State private var uid = UUID().uuidString
  var body: some View {
    ScrollView { VStack(alignment: .leading, spacing: 12) {
      if note.kind.str == "list" { ListNote(note: note) { await open() } } else {
        Words("Title", text: $keep.title, axis: .vertical).font(.system(size: 28, weight: .bold)).textFieldStyle(.plain)
        TextEditor(text: $keep.body).scrollContentBackground(.hidden).font(.system(size: 16)).lineSpacing(4).frame(minHeight: 420).accessibilityLabel("Note")
        if keep.clash != nil { HStack { Text("Also changed somewhere else."); Button("Keep both") { keep.settle(both: true) }.buttonStyle(.main); Button("Use the other") { keep.settle(both: false) }.buttonStyle(.pill) } }
      }
      Text(keep.state).soft()
    }.disabled(busy).padding(20).panel().padding(16).frame(maxWidth: 860).frame(maxWidth: .infinity) }
      .toolbar { Done { hideKeyboard() } }.toolbar { if key != nil { ToolbarItem { Menu("More", systemImage: "ellipsis.circle") { Button(note.pinned.on ? "Unpin" : "Pin", systemImage: "pin") { Task { _ = await app.act("knowledge/change", ["id": key, "pinned": !note.pinned.on], "Done."); await open() } }; ShareLink(item: keep.title + "\n\n" + keep.body); Button("Delete", systemImage: "trash", role: .destructive) { app.do("knowledge/remove", ["id": key], "Note deleted."); close() } } } } }
      .onDisappear { keep.flush(); app.turn += 1 }.task { if id > 0 { key = id }; await open() }
  }
  private func open() async {
    if let key { do { note = try await app.client.get("knowledge/note", ["id": String(key)]) } catch { app.fail(error) } }
    keep.send = { k, rev, pen in let r = try await app.client.post("knowledge/save", ["id": key, "uid": uid, "title": k.title, "body": k.body, "rev": rev, "pen": pen]); if let n = r.key.int { key = n }; return r }
    keep.begin("note:\(key.map(String.init) ?? "new")", body: note.body.str, title: note.title.str, rev: note.rev.str); busy = false
  }
}
struct ListNote: View {
  @Environment(Sauron.self) private var app; @Environment(\.paint) private var p; let note: J, again: () async -> Void; @State private var editing: J?; @State private var adding = false
  var body: some View {
    HStack { Text(note.title.str).font(.system(size: 28, weight: .bold)); Spacer(); Button("Add", systemImage: "plus") { adding = true }.buttonStyle(.main) }
    if note.rows.list.isEmpty { Empty("Nothing on this list yet.") }
    Lines(note.rows.list) { r in Button { editing = r } label: { VStack(alignment: .leading, spacing: 2) { ForEach(Array(note.columns.list.enumerated()), id: \.offset) { i, c in if let v = r.cells[c.id.str].text { i == 0 ? Text(v).fontWeight(.semibold) : Text("\(c.name.str): \(v)").font(.system(size: 14)).foregroundStyle(p.soft) } } }.frame(maxWidth: .infinity, alignment: .leading).multilineTextAlignment(.leading) }.buttonStyle(.quiet) }
      .sheet(isPresented: $adding) { RowForm(note: note, again: again) }.sheet(item: Binding { editing.map(Held.init) } set: { editing = $0?.j }) { RowForm(note: note, row: $0.j, again: again) }
  }
}
struct RowForm: View {
  @Environment(Sauron.self) private var app; let note: J; var row: J?; let again: () async -> Void; @State private var cells: [String: String] = [:]
  var body: some View { Ask(title: row == nil ? "Add to \(note.title.str)" : "Edit", remove: row.map { r in { Task { _ = await app.act("knowledge/row", ["id": r.id.int, "remove": true], "Removed."); await again() } } }) { let ok = await app.act("knowledge/row", ["id": row?.id.int, "list": note.id.int, "cells": cells], "Saved.") != nil; await again(); return ok } content: { ForEach(note.columns.list, id: \.self) { c in Words(c.name.str, text: Binding { cells[c.id.str] ?? "" } set: { cells[c.id.str] = $0 }, axis: .vertical) } }.onAppear { for c in note.columns.list { cells[c.id.str] = row?.cells[c.id.str].str ?? "" } } }
}
