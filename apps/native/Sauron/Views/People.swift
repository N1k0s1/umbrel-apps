import PhotosUI
import SwiftUI

struct PeopleView: View {
  @Environment(Sauron.self) private var app; @Environment(\.paint) private var p; @Environment(\.wide) private var wide
  @State private var q = ""; @State private var asked = ""; @State private var sort = "last"; @State private var show = "talked"; @State private var area = ""; @State private var tag = ""; @State private var most = 60; @State private var adding = false; @State private var matches: [J] = []; @State private var areas: [J] = []; @State private var tags: [J] = []
  var body: some View {
    let _ = (areas, tags) // Read here so the button is drawn again when they come. See NotesView.
    Sheet(title: "People", side: { Button("Add somebody", systemImage: "plus") { adding = true }.buttonStyle(.main) }) {
      HStack(spacing: 8) { Box("Search people", text: $q).autocorrectionDisabled().task(id: q) { try? await Task.sleep(for: .milliseconds(220)); if !Task.isCancelled { asked = q; most = 60 } }; filter }
      if asked.isEmpty, let m = matches.first { SamePerson(m: m, left: matches.count) }
      Load(path: "people", query: ["q": asked.isEmpty ? nil : asked, "sort": sort, "show": asked.isEmpty ? show : "all", "area": area.isEmpty ? nil : area, "tag": tag.isEmpty ? nil : tag]) { d in
        let all = d.people.list
        if all.isEmpty { Empty(asked.isEmpty ? "Nobody here." : "Nobody called that.").panel() } else {
          LazyVStack(spacing: 0) { ForEach(Array(all.prefix(most).enumerated()), id: \.element.id) { i, x in
            if i > 0 { Rectangle().fill(p.line).frame(height: 1) }
            Button { if let id = x.id.int { app.open(.person(id)) } } label: { HStack(spacing: 13) {
              Face(id: x.id.int, name: x.name.str, size: 42)
              VStack(alignment: .leading, spacing: 1) { HStack(spacing: 5) { Text(x.name.text ?? x.email.text ?? x.phone.str).font(.system(size: 16, weight: .semibold)).lineLimit(1); if x.favourite.on { Image(systemName: "star.fill").font(.system(size: 11)).foregroundStyle(p.hot) } }; Text([x.company.text, x.tags.list.isEmpty ? nil : x.tags.list.map(\.str).joined(separator: ", ")].compactMap { $0 }.joined(separator: " \u{b7} ")).soft().lineLimit(1) }
              Spacer(minLength: 8); VStack(alignment: .trailing, spacing: 1) { Text(Day.ago(x.last_at.date)).font(.system(size: 14)); Text(x.last_source.text.map(appName) ?? "").soft(12) }
            }.padding(.horizontal, 16).padding(.vertical, 9) }.buttonStyle(.quiet)
          }; if all.count > most { Button("Show more") { most += 100 }.buttonStyle(.pill).padding(14).onAppear { most += 100 } } }.panel()
        }
        Color.clear.frame(height: 0).onChange(of: d, initial: true) { areas = d.areas.list; tags = d.tags.list }
      }
    }.sheet(isPresented: $adding) { AddPerson() }.task(id: app.turn) { matches = (try? await app.client.get("matches"))?.list ?? [] }
  }
  /// Who shows, and in what order, in one place.
  private var filter: some View {
    let parts = [("", "All of life")] + areas.map { ($0.id.str, $0.name.str) }, groups = [("", "All groups")] + tags.map { ($0.tag.str, "\($0.tag.str) (\($0.n.int ?? 0))") }
    let on = [show == "talked" ? nil : shows.first { $0.0 == show }?.1, area.isEmpty ? nil : parts.first { $0.0 == area }?.1, tag.isEmpty ? nil : tag, sort == "last" ? nil : sorts.first { $0.0 == sort }?.1].compactMap { $0 }
    return FilterMenu(says: on.isEmpty ? "Filter" : on.joined(separator: ", "), on: !on.isEmpty) {
      pick("Show", $show, shows); pick("Sort by", $sort, sorts); pick("Part of life", $area, parts); if !tags.isEmpty { pick("Group", $tag, groups) }
      if !on.isEmpty { Button("Clear", systemImage: "xmark") { show = "talked"; sort = "last"; area = ""; tag = "" } }
    }
  }
  private let shows = [("talked", "Talked to"), ("all", "Everyone"), ("favourites", "Favourites"), ("hidden", "Hidden")], sorts = [("last", "Last talked"), ("most", "Most lately"), ("name", "Name"), ("added", "Newest")]
  private func pick(_ name: String, _ on: Binding<String>, _ all: [(String, String)]) -> some View { Picker(name, selection: on) { ForEach(all, id: \.0) { Text($0.1).tag($0.0) } }.pickerStyle(.menu) }
}
struct AddPerson: View { @Environment(Sauron.self) private var app; @State private var name = ""; var body: some View { Ask(title: "Add somebody", go: "Add", ready: !name.trimmingCharacters(in: .whitespaces).isEmpty) { guard let r = await app.act("people/add", ["name": name]) else { return false }; if let id = r.id.int { app.open(.person(id)) }; return true } content: { Words("Name", text: $name) } } }
struct SamePerson: View {
  @Environment(Sauron.self) private var app; let m: J, left: Int
  var body: some View {
    Card("person.2.badge.gearshape", "Same person? \(left) to go through") {
      HStack(alignment: .top, spacing: 14) { ForEach(["a", "b"], id: \.self) { k in VStack(alignment: .leading, spacing: 3) { PersonLine(id: m["\(k)_id"].int, name: m["\(k)_name"].str); ForEach(m["\(k)_keys"].list.prefix(3), id: \.self) { Text($0.str.split(separator: ":", maxSplits: 1).last.map(String.init) ?? "").soft(12).lineLimit(1) } }.frame(maxWidth: .infinity, alignment: .leading) } }
      HStack { Button("Same person") { app.do("matches/decide", ["id": m.id.int, "same": true], "Joined into one.") }.buttonStyle(.main); Button("Different people") { app.do("matches/decide", ["id": m.id.int, "same": false], "Kept apart.") }.buttonStyle(.pill) }
    }
  }
}

struct PersonView: View {
  @Environment(Sauron.self) private var app; @Environment(\.paint) private var p; @Environment(\.wide) private var wide; @Environment(\.openURL) private var web; let id: Int
  @State private var tab = "over"; @State private var reminding = false; @State private var noting = false; @State private var editing = false; @State private var picturing = false; @State private var copied: String?
  var body: some View {
    let _ = copied // Read here, or the menu does not offer to share what was copied.
    ScrollView { VStack(alignment: .leading, spacing: 16) {
      Load(path: "person", query: ["id": String(id)]) { x in
        header(x).onAppear { if let n = x.name.text { app.been("person:\(id)\n\(n)") } }
        Seg(all: [("over", "Overview"), ("email", "Emails \(x.emails.int ?? 0)"), ("message", "Messages \(x.messages.int ?? 0)"), ("call", "Calls \(x.calls.int ?? 0)"), ("about", "Details")], on: $tab)
        switch tab {
        case "over": Row { if wide { Story(id: id, name: x.name.str); VStack(spacing: 16) { about(x); notes(x) }.frame(maxWidth: 360) } else { Replies(person: id); about(x); notes(x); Story(id: id, name: x.name.str, replies: false) } }
        case "about": about(x); notes(x); addresses(x)
        default: Timeline(id: id, kind: tab, name: x.name.str)
        }
      }
    }.frame(maxWidth: 1160).padding(.horizontal, wide ? 28 : 16).padding(.top, 10).padding(.bottom, 40).frame(maxWidth: .infinity) }.refreshable { app.turn += 1 }
  }
  /// Who it is, one line about them, and the few things done most. The rest is behind the dots.
  @ViewBuilder private func header(_ x: J) -> some View {
    let ways = contact(x), way = { (n: String) in ways.first { $0.0 == n } }
    VStack(alignment: .leading, spacing: 16) {
      HStack(alignment: .center, spacing: 16) {
        Button { picturing = true } label: { Face(id: id, name: x.name.str, size: wide ? 88 : 68).overlay(alignment: .bottomTrailing) { if app.faces[String(id)].text == nil { Image(systemName: "camera.fill").font(.system(size: 11)).foregroundStyle(p.ink).frame(width: 26, height: 26).background(Circle().fill(p.solid)).overlay(Circle().strokeBorder(p.line)).offset(x: 3, y: 3) } } }.buttonStyle(.quiet).accessibilityLabel("Change the picture of \(x.name.str)")
        VStack(alignment: .leading, spacing: 3) {
          HStack(alignment: .center, spacing: 6) { Text(x.name.text ?? "No name").font(.system(size: 28, weight: .bold)).tracking(-0.6).fixedSize(horizontal: false, vertical: true).accessibilityAddTraits(.isHeader); Button { app.do("people/change", ["id": id, "patch": ["favourite": !x.favourite.on]], x.favourite.on ? "Taken off favourites." : "Added to favourites.") } label: { Image(systemName: x.favourite.on ? "star.fill" : "star").font(.system(size: 16)).foregroundStyle(x.favourite.on ? p.hot : p.soft).frame(width: 30, height: 30) }.buttonStyle(.quiet).accessibilityLabel("Favourite").accessibilityAddTraits(x.favourite.on ? .isSelected : []) }
          Text(([x.company.text, "Last talked \(Day.ago(x.last_at.date).lowercased())\(x.last_source.text.map { ", " + appName($0) } ?? "")"].compactMap { $0 }).joined(separator: "\n")).soft().fixedSize(horizontal: false, vertical: true)
        }.frame(maxWidth: .infinity, alignment: .leading)
      }
      HStack(spacing: 8) {
        if let w = way("Message") { Button { web(w.1) } label: { Deed("Message", "message") }.buttonStyle(.quiet) }
        if let w = way("Call") { Button { web(w.1) } label: { Deed("Call", "phone") }.buttonStyle(.quiet) }
        Button { reminding = true } label: { Deed("Remind me", "bell") }.buttonStyle(.quiet)
        Menu {
          Button("Edit", systemImage: "pencil") { editing = true }; Button("Add a note", systemImage: "square.and.pencil") { noting = true }
          if let w = way("Email") { Button("Email", systemImage: "envelope") { web(w.1) } }
          Divider(); Button("Copy for AI", systemImage: "link") { forAI(x.name.text ?? "No name") }; Button("Copy as text", systemImage: "doc.on.doc") { asText() }; if let copied { ShareLink(item: copied) { Label("Share the text", systemImage: "square.and.arrow.up") } }
          Divider(); Button("Change the picture", systemImage: "camera") { picturing = true }
        } label: { Deed("More", "ellipsis") }.menuStyle(.button).buttonStyle(.quiet).menuIndicator(.hidden).accessibilityLabel("More for \(x.name.str)")
      }.frame(maxWidth: wide ? 460 : .infinity)
    }.padding(18).frame(maxWidth: .infinity, alignment: .leading).panel()
      .sheet(isPresented: $reminding) { ReminderForm(person: (id, x.name.str)) }.sheet(isPresented: $noting) { NoteForm(person: id) }.sheet(isPresented: $editing) { EditPerson(x: x) }.sheet(isPresented: $picturing) { PictureForm(id: id, name: x.name.str) }
  }
  /// One line an assistant can follow, when it has Sauron’s tools.
  private func forAI(_ name: String) { app.copyLink(name, "/people/\(id)") }
  /// The words themselves, for one that does not.
  private func asText() { Task { do { let j = try await app.client.get("write", ["person": String(id), "days": "90"]), t = j["text"].text ?? j.str; copy(t); copied = t; app.say("Copied the last 90 days.") } catch { app.fail(error) } } }
  private func contact(_ x: J) -> [(String, URL, String)] {
    let keys = x.identities.list.map(\.key.str); func first(_ k: String) -> String? { keys.first { $0.hasPrefix(k + ":") }.map { String($0.dropFirst(k.count + 1)) } }
    return [first("phone").flatMap { URL(string: "sms:\($0)") }.map { ("Message", $0, "message") }, first("phone").flatMap { URL(string: "tel:\($0)") }.map { ("Call", $0, "phone") }, first("email").flatMap { URL(string: "mailto:\($0)") }.map { ("Email", $0, "envelope") }].compactMap { $0 }
  }
  @ViewBuilder private func notes(_ x: J) -> some View {
    Card(icon: "note.text", title: "Notes", end: { Button("Add") { noting = true } }) {
      if x.notes.list.isEmpty { Text("Anything worth remembering.").soft() }
      Lines(x.notes.list) { n in VStack(alignment: .leading, spacing: 3) { Text(n.body.str).textSelection(.enabled); Text(Day.ago(n.created_at.date)).soft(12) } }
      let kept = x.learned.list.filter { !$0.kept.exists || $0.kept.on }
      if !kept.isEmpty { Text("From your messages").soft(); Lines(kept, pad: 7) { l in HStack { Text(l["text"].str).font(.system(size: 14)); Spacer(); if !l.kept.exists { Menu("More for this", systemImage: "ellipsis") { Button("Keep") { app.do("people/learned", ["id": l.id.int, "keep": true], "Kept.") }; Button("Wrong") { app.do("people/learned", ["id": l.id.int, "keep": false], "Taken off.") } }.menuStyle(.button).buttonStyle(.quiet).labelStyle(.iconOnly).menuIndicator(.hidden).fixedSize() } } } }
    }
  }
  @ViewBuilder private func about(_ x: J) -> some View {
    Card(icon: "person", title: "About", end: { Button("Edit") { editing = true } }) {
      let what = x.about.summary.text ?? x.about.text, groups = x.areas.list.map { a in app.areas.first { $0.id == a }?.name.str ?? a.str } + x.tags.list.map(\.str)
      if let what { Text(what).fixedSize(horizontal: false, vertical: true) }
      if !groups.isEmpty { Flow { ForEach(groups, id: \.self) { Tag(text: $0) } } }
      let rows: [(String, String?)] = [("Birthday", birthday(x.birthday.text)), ("Company or school", x.company.text), ("How you met", x.met.text)] + x["fields"].list.map { ($0.label.str, $0.value.text) }
      ForEach(rows.filter { $0.1 != nil }, id: \.0) { k, v in VStack(alignment: .leading, spacing: 1) { Text(k).soft(); Text(v!).textSelection(.enabled) } }
      if what == nil, groups.isEmpty, rows.allSatisfy({ $0.1 == nil }) { Text("Nothing filled in yet.").soft() }
      if !x.relationships.list.isEmpty { Text("People they know").soft(); Lines(x.relationships.list, pad: 6) { r in PersonLine(id: r.other_id.int, name: r.name.str, about: r.type.str) } }
    }
  }
  @ViewBuilder private func addresses(_ x: J) -> some View { Card("at", "Addresses and numbers") { Lines(x.identities.list, pad: 7) { i in let s = i.key.str.split(separator: ":", maxSplits: 1).map(String.init); VStack(alignment: .leading, spacing: 0) { Text(s.last ?? "").textSelection(.enabled).lineLimit(1); Text(s.first?.capitalized ?? "").soft(12) } } } }
}
/// One of the things to do with somebody: a picture with its name under it.
struct Deed: View { @Environment(\.paint) private var p; let name: String, icon: String; init(_ n: String, _ i: String) { name = n; icon = i }; var body: some View { VStack(spacing: 5) { Image(systemName: icon).font(.system(size: 18, weight: .medium)).foregroundStyle(p.hot).frame(height: 22); Text(name).font(.system(size: 12, weight: .medium)).lineLimit(1) }.frame(maxWidth: .infinity, minHeight: 56).background(RoundedRectangle(cornerRadius: 14, style: .continuous).fill(p.lift)) } }
func birthday(_ b: String?) -> String? {
  guard let b, b.count >= 6 else { return nil }; let md = b.suffix(5), year = Int(b.prefix(4)); guard let d = Day.read("2024-\(md)") else { return b }; let t = d.formatted(.dateTime.day().month(.wide)); guard let year, let born = Day.read("\(year)-\(md)") else { return t }
  return "\(t) \(year) (\(Calendar.current.dateComponents([.year], from: born, to: .now).year ?? 0))"
}
extension Sauron {
  /// One line an assistant can follow, when it has Sauron's tools. The web pages copy the same one.
  func copyLink(_ name: String, _ path: String) { guard var at = client.base?.absoluteString else { return }; while at.hasSuffix("/") { at.removeLast() }; copy("\(name) in Sauron: \(at)\(path) (open it with the life_open tool)"); say("Copied. Paste it into Claude.") }
}
@MainActor func copy(_ s: String) {
  #if os(macOS)
  NSPasteboard.general.clearContents(); NSPasteboard.general.setString(s, forType: .string)
  #else
  UIPasteboard.general.string = s
  #endif
}

/// Moments that mattered, then what was said each month.
struct Story: View {
  @Environment(Sauron.self) private var app; @Environment(\.paint) private var p; let id: Int, name: String; var replies = true
  var body: some View {
    Load(path: "story", query: ["id": String(id)]) { s in
      VStack(alignment: .leading, spacing: 14) {
        if replies { Replies(person: id) }
        if s.latest.exists { Card("bubble.left", "Last") { VStack(alignment: .leading, spacing: 3) { Text("\(s.latest.mine.on ? "You" : name), \(Day.ago(s.latest.at.date).lowercased()) on \(appName(s.latest.source.str))").soft(); Text(s.latest.kind.str == "email" ? s.latest.title.str : flat(s.latest.snippet.str)).lineLimit(4) } } }
        if !s.coming.list.isEmpty { Card("calendar.badge.clock", "Coming up") { Lines(s.coming.list) { entry($0) } } }
        if !s.moments.list.isEmpty { Card("star", "Moments") { Lines(s.moments.list) { m in VStack(alignment: .leading, spacing: 2) { Text(m.title.str).fontWeight(.semibold); Text([Day.long(m.day.str), m.place.text].compactMap { $0 }.joined(separator: ", ")).soft(); if let b = m.body.text { Text(b).font(.system(size: 14)) } } } } }
        if !s.entries.list.isEmpty { Card("calendar", "Together") { Lines(Array(s.entries.list.prefix(25))) { entry($0) } } }
        if !s.journal.list.isEmpty { Card("book.closed", "In your journal") { Lines(s.journal.list) { j in Button { app.open(.journal(j.day.str)) } label: { VStack(alignment: .leading, spacing: 2) { Text(Day.long(j.day.str)).fontWeight(.semibold); Text(j.body.str).soft().lineLimit(3).multilineTextAlignment(.leading) } }.buttonStyle(.quiet) } } }
        if !s.often.list.isEmpty { Card("person.3", "Often with") { Flow { ForEach(s.often.list, id: \.self) { o in Button(o.name.str) { if let i = o.id.int { app.open(.person(i)) } }.buttonStyle(.smallPill) } } } }
      }
    }
  }
  private func entry(_ e: J) -> some View { Button { if let r = e.ref.int { app.open(.event(r)) } } label: { VStack(alignment: .leading, spacing: 2) { Text(e.title.str).fontWeight(.semibold).multilineTextAlignment(.leading); Text([Day.short(Day.write(e.at.date ?? .now)) + ", " + Day.time(e.at.date), e.people.list.isEmpty ? nil : "with " + e.people.list.map(\.name.str).joined(separator: ", ")].compactMap { $0 }.joined(separator: " ")).soft().lineLimit(2).multilineTextAlignment(.leading) } }.buttonStyle(.quiet) }
}
struct Timeline: View {
  @Environment(Sauron.self) private var app; @Environment(\.paint) private var p; let id: Int, kind: String, name: String
  @State private var all: [J] = []; @State private var next: Int?; @State private var busy = true
  var body: some View {
    LazyVStack(alignment: .leading, spacing: 0) {
      ForEach(Array(all.enumerated()), id: \.offset) { i, e in
        if i > 0 { Rectangle().fill(p.line).frame(height: 1) }
        Button { if let r = e.ref.int { app.open(kind == "email" ? .email(r) : .chat(r, name)) } } label: { VStack(alignment: .leading, spacing: 3) { HStack { Text(kind == "email" ? e.title.str : appName(e.source.str)).fontWeight(.semibold).lineLimit(1); if e.unread.on { Circle().fill(p.hot).frame(width: 7, height: 7) }; Spacer(); Text("\(Day.dayMonth(Day.write(e.at.date ?? .now))), \(Day.time(e.at.date))").soft() }; Text((e.mine.on ? "You: " : "") + (kind == "email" ? gist(e.snippet.str) : flat(e.snippet.str))).soft().lineLimit(kind == "email" ? 1 : 2).multilineTextAlignment(.leading) }.padding(.horizontal, 16).padding(.vertical, 11) }.buttonStyle(.quiet).disabled(kind == "call")
      }
      if busy { ProgressView().frame(maxWidth: .infinity).padding(20) } else if next != nil { Color.clear.frame(height: 1).onAppear { more() } } else if all.isEmpty { Empty("Nothing here.") }
    }.panel().task(id: "\(kind)\(app.turn)") { busy = true; all = []; next = nil; await load(0) }
  }
  private func more() { if let n = next, !busy { busy = true; Task { await load(n) } } }
  private func load(_ from: Int) async { do { let j = try await app.client.get("timeline", ["id": String(id), "kind": kind, "offset": String(from)]); all += j.entries.list; next = j.next.int } catch { app.fail(error); next = nil }; busy = false }
}
/// One conversation, newest at the bottom.
struct ChatView: View {
  @Environment(Sauron.self) private var app; @Environment(\.paint) private var p; let ref: Int, name: String
  @State private var all: [J] = []; @State private var older: String?; @State private var busy = false
  var body: some View {
    ScrollView { LazyVStack(spacing: 5) {
      if older != nil { Button("Earlier") { Task { await load() } }.buttonStyle(.pill).padding() }
      ForEach(Array(all.enumerated()), id: \.offset) { i, m in
        let day = Day.write(m.at.date ?? .now); if i == 0 || Day.write(all[i - 1].at.date ?? .now) != day { Text(Day.short(day)).soft(12).backed().padding(.top, 12) }
        HStack { if m.mine.on { Spacer(minLength: 50) }; VStack(alignment: m.mine.on ? .trailing : .leading, spacing: 2) { Text(m.body.str).textSelection(.enabled).padding(.horizontal, 14).padding(.vertical, 9).background(RoundedRectangle(cornerRadius: 18).fill(m.mine.on ? p.mine : p.solid)); Text(Day.time(m.at.date)).soft(12).padding(.horizontal, 8).padding(.vertical, 2).background(Capsule().fill(p.solid)) }; if !m.mine.on { Spacer(minLength: 50) } }
      }
    }.padding(16).frame(maxWidth: 760).frame(maxWidth: .infinity) }.defaultScrollAnchor(.bottom).navigationTitle(name).task { if all.isEmpty { await load() } }
  }
  private func load() async { guard !busy else { return }; busy = true; do { let j = try await app.client.get("chat", ["ref": String(ref), "before": older]); all = j.messages.list.sorted { $0.at.str < $1.at.str } + all; older = j.older.text } catch { app.fail(error) }; busy = false }
}
struct EmailView: View {
  @Environment(Sauron.self) private var app; let ref: Int; @State private var all: [J] = []
  /// An older Sauron does not say which account it is in, and then Gmail is the place to answer.
  private var answer: (() -> Void)? {
    guard let a = all.first?.account.text, let m = all.last(where: { !$0.mine.on }) ?? all.last else { return nil }
    return { let s = m.title.str; app.write(Draft(account: a, to: m.mine.on ? m.to.str : m["from"].str, subject: s.lowercased().hasPrefix("re:") ? s : "Re: \(s)", body: quoted(m), answers: all.last?.ref.int)) }
  }
  var body: some View {
    let _ = all // Read here so the bar and the menu are drawn again when the email comes. See NotesView.
    ScrollView { Load(path: "thread", query: ["ref": String(ref)]) { t in VStack(alignment: .leading, spacing: 14) {
      Text(t.list.first?.title.text ?? "No subject").font(.system(size: 28, weight: .bold)).fixedSize(horizontal: false, vertical: true).accessibilityAddTraits(.isHeader)
      if let a = t.list.first?.account.text { Account(a) }
      ForEach(t.list, id: \.ref) { m in Letter(m: m, open: m == t.list.last || m == t.list.last { !$0.mine.on }) }
      if t.list.first?.account.exists != true, let u = t.list.last?.url.text.flatMap(URL.init) { Link("Reply in Gmail", destination: u).buttonStyle(.main) }
    }.onChange(of: t, initial: true) { all = t.list } }.padding(16).frame(maxWidth: 820).frame(maxWidth: .infinity) }
      .replying(answer)
      .toolbar { ToolbarItem { More("More for this email", bare: true) {
        Button("Remind me", systemImage: "bell") { let m = all.last { !$0.mine.on } ?? all.last ?? .none; app.do("reminders/add", ["title": "Reply to \(sender(m["from"].str)): \(m.title.str)", "due": Day.add(Day.today, 1)], "Reminder added for tomorrow.") }
        if let u = all.last?.url.text.flatMap(URL.init) { Link(destination: u) { Label("Open in Gmail", systemImage: "arrow.up.right.square") } }
      } } }
  }
}

struct NoteForm: View { @Environment(Sauron.self) private var app; let person: Int; @State private var words = ""; var body: some View { Ask(title: "New note", go: "Add", ready: !words.isEmpty) { await app.act("people/note", ["person": person, "body": words], "Note added.") != nil } content: { Words("What to remember", text: $words, axis: .vertical).lineLimit(5...12) } } }
struct EditPerson: View {
  @Environment(Sauron.self) private var app; let x: J; @State private var name = ""; @State private var company = ""; @State private var met = ""; @State private var tags = ""; @State private var born = Date.now; @State private var has = false; @State private var year = true
  var body: some View {
    Ask(title: "Edit", ready: !name.isEmpty) {
      let md = Day.write(born).suffix(5), was = x.birthday.text, birthday: String? = has ? (year ? Day.write(born) : "--\(md)") : nil
      var patch: [String: Any] = [:]; if name != x.name.str { patch["name"] = name }; if company != x.company.str { patch["company"] = company }; if met != x.met.str { patch["met"] = met }
      if birthday != was, has || was != nil { patch["birthday"] = birthday ?? NSNull() }; let t = tags.split(separator: ",").map { $0.trimmingCharacters(in: .whitespaces) }.filter { !$0.isEmpty }; if t != x.tags.list.map(\.str) { patch["tags"] = t }
      return patch.isEmpty ? true : await app.act("people/change", ["id": x.id.int, "patch": patch], "Saved.") != nil
    } content: {
      Words("Name", text: $name); Words("Company or school", text: $company); Words("How you met", text: $met, axis: .vertical); Words("Groups, with commas", text: $tags)
      Toggle("Birthday", isOn: $has); if has { DatePicker("Date", selection: $born, in: ...Date.now, displayedComponents: .date); Toggle("I know the year", isOn: $year) }
    }.onAppear { name = x.name.str; company = x.company.str; met = x.met.str; tags = x.tags.list.map(\.str).joined(separator: ", "); if let b = x.birthday.text { has = true; year = !b.hasPrefix("-"); born = Day.read(year ? b : "2008-\(b.suffix(5))") ?? .now } }
  }
}

/// Take or choose a photo, move it until the face fills the circle, or pick a face found in your photos.
struct PictureForm: View {
  @Environment(Sauron.self) private var app; @Environment(\.dismiss) private var close; @Environment(\.paint) private var p; let id: Int, name: String
  @State private var item: PhotosPickerItem?; @State private var photo: CGImage?; @State private var zoom: CGFloat = 1; @State private var from: CGFloat = 1; @State private var at = CGSize.zero; @State private var start = CGSize.zero; @State private var busy = false; @State private var camera = false; @State private var file = false
  private let side: CGFloat = 270
  var body: some View {
    NavigationStack { ScrollView { VStack(spacing: 18) {
      if let photo {
        let fit = side / CGFloat(min(photo.width, photo.height)), w = CGFloat(photo.width) * fit * zoom, h = CGFloat(photo.height) * fit * zoom
        Image(decorative: photo, scale: 1).resizable().frame(width: w, height: h).offset(at).frame(width: side, height: side).clipShape(Circle()).overlay(Circle().strokeBorder(.white.opacity(0.5), lineWidth: 2)).contentShape(Circle())
          .gesture(DragGesture().onChanged { at = held(CGSize(width: start.width + $0.translation.width, height: start.height + $0.translation.height), w, h) }.onEnded { _ in start = at })
          .simultaneousGesture(MagnifyGesture().onChanged { zoom = min(6, max(1, from * $0.magnification)) }.onEnded { _ in from = zoom; at = held(at, side * zoom, side * zoom); start = at })
        HStack { Image(systemName: "minus.magnifyingglass"); Slider(value: $zoom, in: 1...6) { e in if !e { from = zoom; at = held(at, w, h); start = at } }; Image(systemName: "plus.magnifyingglass") }.padding(.horizontal, 30)
        Text("Move it until the face fills the circle.").foregroundStyle(.secondary); Button(busy ? "Saving" : "Save picture") { save(photo) }.buttonStyle(.main).disabled(busy); Button("Choose another") { self.photo = nil }
      } else {
        Face(id: id, name: name, size: 130).padding(.top, 10)
        VStack(spacing: 10) {
          PhotosPicker(selection: $item, matching: .images) { Label("Choose from your photos", systemImage: "photo.on.rectangle").frame(maxWidth: .infinity) }.buttonStyle(.main)
          #if os(iOS)
          if UIImagePickerController.isSourceTypeAvailable(.camera) { Button { camera = true } label: { Label("Take a photo", systemImage: "camera").frame(maxWidth: .infinity) }.buttonStyle(.pill) }
          #endif
          Button { file = true } label: { Label("Choose a file", systemImage: "folder").frame(maxWidth: .infinity) }.buttonStyle(.pill)
          if app.faces[String(id)].exists { Button("Remove the picture", role: .destructive) { app.do("faces/remove", ["person": id], "Picture taken off."); close() }.padding(.top, 4) }
        }.frame(maxWidth: 320)
        Load(path: "faces") { d in let g = d.groups.list.filter { $0.person.id.int == id } + d.groups.list.filter { !$0.person.exists && !$0.never.on }; if !g.isEmpty { VStack(alignment: .leading) { Text("Faces found in your photos").foregroundStyle(.secondary); LazyVGrid(columns: [GridItem(.adaptive(minimum: 72))], spacing: 12) { ForEach(Array(g.prefix(40)), id: \.id) { x in Button { app.do("faces/link", ["group": x.id.int, "person": id, "main": true], "Picture changed."); close() } label: { VStack(spacing: 3) { Shot(of: x.of.str); Text("\(x.photos.int ?? 0)").font(.caption).foregroundStyle(.secondary) } }.buttonStyle(.quiet) } } } } }
      }
    }.padding(20) }.navigationTitle("Picture of \(name)").toolbar { ToolbarItem(placement: .cancellationAction) { Button("Close") { close() } } } }
      .frame(minWidth: 380, minHeight: 480).environment(\.colorScheme, p.dark ? .dark : .light)
      .onChange(of: item) { guard let item else { return }; Task { if let d = try? await item.loadTransferable(type: Data.self) { take(d) } else { app.fail(Fail(message: "That picture could not be read.")) }; self.item = nil } }
      .fileImporter(isPresented: $file, allowedContentTypes: [.image]) { r in if case .success(let u) = r { let ok = u.startAccessingSecurityScopedResource(); if let d = try? Data(contentsOf: u) { take(d) }; if ok { u.stopAccessingSecurityScopedResource() } } }
      #if os(iOS)
      .fullScreenCover(isPresented: $camera) { Camera { take($0) }.ignoresSafeArea() }
      #endif
  }
  private func held(_ s: CGSize, _ w: CGFloat, _ h: CGFloat) -> CGSize { let x = max(0, (w - side) / 2), y = max(0, (h - side) / 2); return CGSize(width: min(x, max(-x, s.width)), height: min(y, max(-y, s.height))) }
  /// Read at a sensible size and the right way up.
  private func take(_ d: Data) {
    guard let s = CGImageSourceCreateWithData(d as CFData, nil), let i = CGImageSourceCreateThumbnailAtIndex(s, 0, [kCGImageSourceCreateThumbnailFromImageAlways: true, kCGImageSourceCreateThumbnailWithTransform: true, kCGImageSourceThumbnailMaxPixelSize: 2400] as CFDictionary) else { return app.fail(Fail(message: "That picture could not be read.")) }
    photo = i; zoom = 1; from = 1; at = .zero; start = .zero
  }
  private func save(_ i: CGImage) {
    let k = CGFloat(min(i.width, i.height)) / side / zoom, half = side / 2 * k, c = CGPoint(x: CGFloat(i.width) / 2 - at.width * k, y: CGFloat(i.height) / 2 - at.height * k), edge = 512
    guard let cut = i.cropping(to: CGRect(x: c.x - half, y: c.y - half, width: half * 2, height: half * 2)), let g = CGContext(data: nil, width: edge, height: edge, bitsPerComponent: 8, bytesPerRow: 0, space: CGColorSpace(name: CGColorSpace.sRGB)!, bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue) else { return }
    g.interpolationQuality = .high; g.draw(cut, in: CGRect(x: 0, y: 0, width: edge, height: edge)); let out = NSMutableData()
    guard let small = g.makeImage(), let to = CGImageDestinationCreateWithData(out, "public.jpeg" as CFString, 1, nil) else { return }
    CGImageDestinationAddImage(to, small, [kCGImageDestinationLossyCompressionQuality: 0.86] as CFDictionary); CGImageDestinationFinalize(to)
    busy = true; Task { if await app.act("faces/add", ["person": id, "data": (out as Data).base64EncodedString()], "Picture added.") != nil { close() }; busy = false }
  }
}
struct Shot: View { @Environment(Sauron.self) private var app; let of: String; var size: CGFloat = 64; @State private var i: Image?; var body: some View { ZStack { Circle().fill(.gray.opacity(0.25)); if let i { i.resizable().scaledToFill() } }.frame(width: size, height: size).clipShape(Circle()).task(id: of) { i = await Pictures.shared.get(of, app.client) } } }
#if os(iOS)
struct Camera: UIViewControllerRepresentable {
  @Environment(\.dismiss) private var close; let got: (Data) -> Void
  func makeUIViewController(context: Context) -> UIImagePickerController { let c = UIImagePickerController(); c.sourceType = .camera; c.delegate = context.coordinator; return c }
  func updateUIViewController(_ c: UIImagePickerController, context: Context) {}
  func makeCoordinator() -> Holder { Holder(self) }
  final class Holder: NSObject, UIImagePickerControllerDelegate, UINavigationControllerDelegate { let of: Camera; init(_ c: Camera) { of = c }
    func imagePickerController(_ c: UIImagePickerController, didFinishPickingMediaWithInfo info: [UIImagePickerController.InfoKey: Any]) { if let i = info[.originalImage] as? UIImage, let d = i.jpegData(compressionQuality: 0.92) { of.got(d) }; of.close() }
    func imagePickerControllerDidCancel(_ c: UIImagePickerController) { of.close() } }
}
#endif

struct TouchView: View {
  @Environment(Sauron.self) private var app; @Environment(\.paint) private var p
  var body: some View {
    Sheet(title: "Keep in touch", under: "Set how often, and it says when it has been too long.", most: 900) { Load(path: "touch") { d in
      let due = d.people.list.filter(\.due.on), rest = d.people.list.filter { !$0.due.on }
      if !due.isEmpty { Heading("Due"); list(due, d) }; if !rest.isEmpty { Heading("On track"); list(rest, d) }
      if !d.suggestions.list.isEmpty { Heading("Worth adding"); VStack(spacing: 0) { Lines(d.suggestions.list) { s in HStack { PersonLine(id: s.id.int, name: s.name.str, about: s.why.str == "quiet" ? "Gone quiet. Last talked \(Day.ago(s.last_at.date).lowercased())" : "You talk often"); Button("Add") { app.do("touch/set", ["person": s.id.int, "every": s.every.int], "Added.") }.buttonStyle(.smallPill) } } }.padding(.horizontal, 16).panel() }
    } }
  }
  private func list(_ all: [J], _ d: J) -> some View { VStack(spacing: 0) { Lines(all) { x in HStack { PersonLine(id: x.id.int, name: x.name.str, about: x.last_at.exists ? "\(Day.ago(x.last_at.date)), \(appName(x.last_source.str))" : "Never talked"); Menu(d.rhythms.list.first { $0.days == x.every }?.name.str ?? "Every \(x.every.int ?? 0) days") { ForEach(d.rhythms.list, id: \.self) { r in Button(r.name.str) { app.do("touch/set", ["person": x.id.int, "every": r.days.int], "Changed.") } }; Divider(); Button("In a week") { app.do("touch/snooze", ["person": x.id.int, "until": Day.iso(.now.addingTimeInterval(7 * 86400))], "Back in a week.") }; Button("Stop", role: .destructive) { app.do("touch/set", ["person": x.id.int, "every": nil], "Taken off.") } }.menuStyle(.button).buttonStyle(.quiet).foregroundStyle(p.hot).fixedSize().font(.system(size: 14)) } } }.padding(.horizontal, 16).panel() }
}

/// Everything that happened or is coming, with who was there. The calendar shows it as its List view.
struct EventsList: View {
  @Environment(Sauron.self) private var app; @Environment(\.paint) private var p; @State private var when = "coming"; @State private var all: [J] = []; @State private var next: Int?; @State private var busy = true
  var body: some View {
    ScrollView { VStack(alignment: .leading, spacing: 12) {
      Seg(all: [("coming", "Coming up"), ("past", "Past")], on: $when)
      let months = all.reduce(into: [(String, [J])]()) { o, e in if o.last?.0 == e.month.str { o[o.count - 1].1.append(e) } else { o.append((e.month.str, [e])) } }
      ForEach(months, id: \.0) { m, rows in Heading(Day.read(m + "-01")?.formatted(.dateTime.month(.wide).year()) ?? m); VStack(spacing: 0) { Lines(rows) { e in Button { if let r = e.ref.int { app.open(.event(r)) } } label: { HStack(alignment: .top, spacing: 14) { VStack { Text(e.at.date?.formatted(.dateTime.weekday(.abbreviated)) ?? "").soft(12); Text(e.at.date?.formatted(.dateTime.day()) ?? "").font(.system(size: 20, weight: .bold)) }.frame(width: 40); VStack(alignment: .leading, spacing: 2) { Text(e.title.str).fontWeight(.semibold).multilineTextAlignment(.leading); Text([e.all_day.on ? "All day" : Day.time(e.at.date), e.place.text, (e.count.int ?? 1) > 1 ? "repeats" : nil, e.people.list.isEmpty ? nil : "with " + e.people.list.map(\.name.str).joined(separator: ", ")].compactMap { $0 }.joined(separator: " \u{b7} ")).soft().lineLimit(2).multilineTextAlignment(.leading) }; Spacer(minLength: 0) } }.buttonStyle(.quiet) } }.padding(.horizontal, 16).panel() }
      if busy { ProgressView().frame(maxWidth: .infinity).padding() } else if next != nil { Button("Show more") { Task { await load(next!) } }.buttonStyle(.pill) } else if all.isEmpty { Empty("Nothing here.").panel() }
    }.frame(maxWidth: 900, alignment: .leading).frame(maxWidth: .infinity, alignment: .leading).padding(.bottom, 20) }.scrollIndicators(.hidden).task(id: "\(when)\(app.turn)") { all = []; await load(0) }
  }
  private func load(_ from: Int) async { busy = true; do { let j = try await app.client.get("events", ["when": when, "all": "1", "offset": String(from)]); all = from == 0 ? j.entries.list : all + j.entries.list; next = j.next.int } catch { app.fail(error); next = nil }; busy = false }
}
struct EventView: View {
  @Environment(Sauron.self) private var app; let ref: Int
  var body: some View {
    ScrollView { Load(path: "event", query: ["ref": String(ref)]) { e in VStack(alignment: .leading, spacing: 14) {
      VStack(alignment: .leading, spacing: 6) { Text(e.title.text ?? "No title").font(.system(size: 28, weight: .bold)); Text("\(Day.long(Day.write(e.at.date ?? .now)))\(e.all_day.on ? "" : ", \(Day.time(e.at.date))\(e.end_at.date.map { " to " + Day.time($0) } ?? "")")").soft().backed(); if let u = e.url.text.flatMap(URL.init) { Link("Open in \(e.source.str == "calendar" ? "Calendar" : appName(e.source.str))", destination: u).buttonStyle(.pill).padding(.top, 6) } }
      if e.source.str == "calendar" { EventDoing(ref: ref) }
      if !e.people.list.isEmpty { Card("person.2", "Who is there") { Brief(ref: ref, people: e.people.list) } }
      if let b = e.body.text { Card("text.alignleft", "Notes") { Text(b).textSelection(.enabled) } }
    }.frame(maxWidth: .infinity, alignment: .leading) }.padding(16).frame(maxWidth: 760).frame(maxWidth: .infinity) }
  }
}
/// Everybody at an event, with what to know before seeing them. A server too old to have a brief shows just the names.
struct Brief: View {
  @Environment(Sauron.self) private var app; @Environment(\.paint) private var p; let ref: Int, people: [J]; @State private var got: [J] = []
  var body: some View {
    Lines(got.isEmpty ? people : got, pad: 9) { x in VStack(alignment: .leading, spacing: 7) {
      PersonLine(id: x.id.int, name: x.name.str)
      VStack(alignment: .leading, spacing: 7) {
        if let a = x.about.text { Text(a).soft() }
        ForEach(x.open.list, id: \.self) { o in Label(o.title.str + (o.due.text.map { ", by \(Day.dayMonth($0))" } ?? ""), systemImage: o.kind.str == "waiting" ? "hourglass" : "hand.raised").font(.system(size: 14, weight: .medium)) }
        if x.met.exists { Button { if let r = x.met.ref.int { app.open(.event(r)) } } label: { Label("Last met \(Day.ago(x.met.at.date).lowercased()): \(x.met.title.str)", systemImage: "calendar").soft().multilineTextAlignment(.leading) }.buttonStyle(.quiet) }
        ForEach(x.last.list.prefix(2), id: \.self) { m in Label("\(m.mine.on ? "You" : "They"), \(Day.ago(m.at.date).lowercased()): \(m.kind.str == "email" ? m.title.str : m["text"].str)", systemImage: m.kind.str == "email" ? "envelope" : "message").soft().lineLimit(3) }
        ForEach(x.notes.list, id: \.self) { n in Label([n.label.text, n.value.text].compactMap { $0 }.joined(separator: ": "), systemImage: "note.text").soft().lineLimit(3) }
      }.padding(.leading, 50)
    } }.task { got = (try? await app.client.get("brief", ["ref": String(ref)]))?.people.list ?? [] }
  }
}
