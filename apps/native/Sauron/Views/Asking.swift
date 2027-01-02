import Charts
import SwiftUI

struct AskView: View {
  @Environment(Sauron.self) private var app; @Environment(\.paint) private var p; @Environment(\.wide) private var wide
  @State private var turns: [Said] = []; @State private var chat: Int?; @State private var title = ""; @State private var text = ""; @State private var deeper = false; @State private var web = false; @State private var options = false; @State private var busy = false; @State private var doing: String?; @State private var starters: [String] = []; @State private var every = false; @State private var state: J = .none; @State private var listing = false; @State private var work: Task<Void, Never>?; @FocusState private var typing: Bool
  struct Said: Identifiable { let id = UUID(); let me: Bool; var text: String; var turn: Int?; var wrong: String?; var offers: [J] = [] }
  var body: some View {
    VStack(spacing: 0) {
      ScrollViewReader { r in ScrollView { VStack(alignment: .leading, spacing: 14) {
        if turns.isEmpty { VStack(alignment: .leading, spacing: 14) {
          Text("Ask").font(.system(size: wide ? 40 : 28, weight: .bold)).tracking(-0.8).accessibilityAddTraits(.isHeader); Text(state.exists && !state.set.on ? "Your assistant is not set up yet. Do it once on the Ask page in a browser." : web ? "It searches the web, and sees nothing of yours. That keeps your records out of searches." : "It reads what Sauron has collected. It can offer to do things, and does nothing until you say so.").soft().backed()
          if state.set.on { Seg(all: [(false, "My life"), (true, "The web")], on: $web) }
          if !web { ForEach(starters.prefix(every ? 20 : 4), id: \.self) { s in Button { send(s) } label: { Text(s).multilineTextAlignment(.leading).padding(14).frame(maxWidth: .infinity, alignment: .leading).panel(16) }.buttonStyle(.quiet) }; if starters.count > 4, !every { Button("More to ask") { every = true }.buttonStyle(.smallPill) } }
        } }
        ForEach(turns) { t in
          if t.me { HStack { Spacer(minLength: 50); Text(t.text).textSelection(.enabled).padding(.horizontal, 16).padding(.vertical, 11).background(RoundedRectangle(cornerRadius: 20).fill(p.mine)) } }
          else { VStack(alignment: .leading, spacing: 10) {
            if !t.text.isEmpty { Written(text: t.text) } else if busy, t.id == turns.last?.id { HStack { ProgressView().controlSize(.small); Text(doing ?? "Thinking").soft() } }
            if let w = t.wrong { Text(w).foregroundStyle(p.bad) }
            ForEach(Array(t.offers.enumerated()), id: \.offset) { i, o in let row = Offer(o: o, open: open) { save(t, o, i, undo: $0, on: $1) }; if o.live.list.isEmpty { row } else { Players(names: o.live.list.map(\.str)) { row } } }
          }.padding(16).frame(maxWidth: .infinity, alignment: .leading).panel() }
        }; Color.clear.frame(height: 1).id("end")
      }.padding(16).frame(maxWidth: 820).frame(maxWidth: .infinity) }.onChange(of: turns.last?.text) { r.scrollTo("end", anchor: .bottom) }.onChange(of: turns.count) { withAnimation { r.scrollTo("end", anchor: .bottom) } }.scrollDismissesKeyboard(.interactively) }
      HStack(alignment: .bottom, spacing: 8) {
        Box(web && turns.isEmpty ? "Ask the web" : "Ask anything", text: $text, axis: .vertical).lineLimit(1...6).focused($typing).onSubmit { send(text) }.submitLabel(.send).accessibilityLabel("Question")
        Menu { Picker("How", selection: $deeper) { Label("Quick", systemImage: "hare").tag(false); Label("Deeper", systemImage: "brain").tag(true) } } label: { Image(systemName: deeper ? "brain" : "hare").frame(width: 40, height: 40).background(Circle().fill(p.lift)) }.menuStyle(.button).buttonStyle(.quiet).menuIndicator(.hidden).fixedSize()
        Button(busy ? "Stop" : "Send", systemImage: busy ? "stop.fill" : "arrow.up") { busy ? stop() : send(text) }.labelStyle(.iconOnly).buttonStyle(.main).disabled(!busy && text.trimmingCharacters(in: .whitespaces).isEmpty)
      }.padding(12).frame(maxWidth: 820).glass(26).padding(.horizontal, 12).padding(.bottom, 10)
    }
    .toolbar { ToolbarItemGroup { Button("Options", systemImage: "slider.horizontal.3") { options = true }; Button("Chats", systemImage: "clock") { listing = true }; Button("New chat", systemImage: "square.and.pencil") { begin() } } }
    .sheet(isPresented: $options) { AskOptions { m in deeper = m == "deeper"; Task { starters = (try? await app.client.get("ask/starters"))?.starters.list.map(\.str) ?? starters } } }
    .sheet(isPresented: $listing) { Chats { open($0) } }
    .task { state = (try? await app.client.get("ask")) ?? .none; starters = (try? await app.client.get("ask/starters"))?.starters.list.map(\.str) ?? []; if let q = app.question { app.question = nil; if q.isEmpty { typing = true } else { begin(); send(q) } } }
    .onChange(of: app.question) { _, q in if let q, !q.isEmpty { app.question = nil; begin(); send(q) } }
  }
  /// What only opens a form, filled in, for the owner to finish.
  private func open(_ o: J) {
    switch o.what.str {
    case "email": app.write(Draft(account: o.account.text, to: o.to.str, cc: o.cc.str, subject: o.subject.str, body: o["body"].str))
    case "event": app.plan(at: o.at.date ?? Plan.soon, start: o)
    default: break
    }
  }
  private func begin() { work?.cancel(); turns = []; web = false; chat = nil; busy = false; doing = nil }
  private func stop() { if let chat { app.client.quietly("ask/stop", ["chat": chat]) }; work?.cancel(); busy = false }
  private func open(_ id: Int) {
    begin(); Task { do { let j = try await app.client.get("ask/chat", ["id": String(id)]); chat = id; turns = j.turns.list.map { Said(me: $0.role.str == "me", text: $0["text"].str, turn: $0.id.int, wrong: $0.error.text) }; for i in turns.indices where !turns[i].me { await offers(i) } } catch { app.fail(error) } }
  }
  private func send(_ q: String) {
    let q = q.trimmingCharacters(in: .whitespacesAndNewlines); guard !q.isEmpty, !busy else { return }; text = ""; typing = false; busy = true; doing = nil; turns.append(Said(me: true, text: q)); turns.append(Said(me: false, text: "")); let at = turns.count - 1
    work = Task {
      do {
        for try await e in try await app.client.lines("ask/send", ["text": q, "chat": chat, "model": deeper ? "deeper" : "quick", "web": web && chat == nil ? true : nil]) { guard turns.indices.contains(at) else { return }
          switch e.type.str {
          case "chat": chat = e.chat.int; turns[at].turn = e.answer.int
          case "text": turns[at].text += e["text"].str
          case "tool": doing = e.name.str == "WebSearch" ? "Searching the web" : "Looking through your data"
          case "error": turns[at].wrong = e.error.str
          default: break
          } }
        await offers(at)
      } catch { if !(error is CancellationError), turns.indices.contains(at) { turns[at].wrong = error.localizedDescription } }
      busy = false
    }
  }
  private func offers(_ i: Int) async { guard turns.indices.contains(i), let t = turns[i].turn, turns[i].text.contains("```save") else { return }; if let j = try? await app.client.get("ask/offers", ["turn": String(t)]) { turns[i].offers = j.offers.list.isEmpty ? j.list : j.offers.list } }
  private func save(_ t: Said, _ o: J, _ i: Int, undo: Bool, on: String?) { let music = o.kind.str == "play"; Task { if await app.act("ask/save", ["turn": t.turn, "n": o.n.int ?? i, "undo": undo, "on": on], music ? (undo ? nil : o.verb.str == "Play next" ? "Up next." : o.verb.str == "Add to queue" ? "Added to the queue." : "Playing.") : undo ? "Undone." : "Saved.") != nil, let i = turns.firstIndex(where: { $0.id == t.id }) { await offers(i) } } }
}
extension Client { func quietly(_ path: String, _ body: [String: Any?]) { Task { _ = try? await post(path, body) } } }
struct Offer: View { @Environment(\.paint) private var p; let o: J; var open: (J) -> Void = { _ in }; let act: (Bool, String?) -> Void; var body: some View { let saved = o.saved.exists; VStack(alignment: .leading, spacing: 10) { HStack { VStack(alignment: .leading, spacing: 1) { Text(o.title.text ?? o.what.str).fontWeight(.semibold); if let d = o.detail.text ?? o.about.text { Text(d).soft().lineLimit(8) }; if let e = o.problem.text { Text(e).font(.system(size: 14)).foregroundStyle(p.bad) } }; Spacer(); if o.open.exists { Button(o.open.what.str == "email" ? "Check and send" : "Check and add") { open(o.open) }.buttonStyle(Pill(main: true, small: true)) } else if !o.problem.exists, !o.fixed.on, saved || (o.choices.list.isEmpty && o.live.list.isEmpty) { Button(saved ? (o.kind.str == "play" ? "Play again" : "Undo") : o.verb.text ?? "Save") { act(saved, nil) }.buttonStyle(Pill(main: !saved, small: true)) } }; if !saved, !o.choices.list.isEmpty { Flow(gap: 8) { ForEach(o.choices.list.map { $0["on"].str }, id: \.self) { k in Button(k) { act(false, k) }.buttonStyle(Pill(main: true)).accessibilityLabel("\(o.title.str) on \(k)") } } } }.frame(maxWidth: .infinity, alignment: .leading).padding(12).background(RoundedRectangle(cornerRadius: 14).fill(p.lift)) } }
/// Headings, lists and bold, as the assistant writes them.
struct Written: View {
  let text: String
  var body: some View {
    let clean = text.replacingOccurrences(of: "(?ms)^[ \\t]*```save.*?(^[ \\t]*```[ \\t]*$|\\z)", with: "", options: .regularExpression).trimmingCharacters(in: .whitespacesAndNewlines)
    VStack(alignment: .leading, spacing: 7) { ForEach(Array(clean.components(separatedBy: "\n").enumerated()), id: \.offset) { _, l in
      let t = l.trimmingCharacters(in: .whitespaces)
      if t.isEmpty { EmptyView() } else if t.hasPrefix("#") { Text(line(String(t.drop { $0 == "#" || $0 == " " }))).font(.system(size: 16, weight: .bold)).padding(.top, 4) }
      else if t.hasPrefix("- ") || t.hasPrefix("* ") { HStack(alignment: .firstTextBaseline, spacing: 8) { Text("\u{2022}"); Text(line(String(t.dropFirst(2)))) }.padding(.leading, CGFloat(l.prefix { $0 == " " }.count) * 5) } else { Text(line(t)) }
    } }.textSelection(.enabled).font(.system(size: 16)).fixedSize(horizontal: false, vertical: true)
  }
  private func line(_ s: String) -> AttributedString { (try? AttributedString(markdown: s, options: .init(interpretedSyntax: .inlineOnlyPreservingWhitespace))) ?? AttributedString(s) }
}
struct Chats: View {
  @Environment(Sauron.self) private var app; @Environment(\.dismiss) private var close; let pick: (Int) -> Void; @State private var all: [J] = []
  var body: some View { NavigationStack { List { ForEach(all, id: \.self) { c in Button { if let i = c.id.int { pick(i) }; close() } label: { VStack(alignment: .leading) { Text(c.title.str).lineLimit(1); Text(Day.ago(c.at.date)).font(.caption).foregroundStyle(.secondary) } }.swipeActions { Button("Delete", role: .destructive) { app.do("ask/delete", ["id": c.id.int], "Chat deleted."); all.removeAll { $0 == c } } } }; if all.isEmpty { Text("No chats yet.") } }.navigationTitle("Chats").toolbar { ToolbarItem(placement: .cancellationAction) { Button("Close") { close() } } } }.frame(minWidth: 340, minHeight: 420).task { all = (try? await app.client.get("ask", ["only": "chats"]))?.chats.list ?? [] } }
}

/// Everything at once.
struct SearchView: View {
  @Environment(Sauron.self) private var app; @Environment(\.paint) private var p; @State private var q = ""; @State private var asked = ""; @State private var kind = ""; @FocusState private var typing: Bool
  var body: some View {
    Sheet(title: "Search", most: 900, side: { if !asked.isEmpty { Button("Copy for AI", systemImage: "link") { app.copyLink("\u{201c}\(asked)\u{201d}", "/search?" + (query(asked, kind))) }.buttonStyle(.smallPill) } }) {
      Box("Messages, emails, people, notes, places", text: $q).focused($typing).autocorrectionDisabled().task(id: q) { try? await Task.sleep(for: .milliseconds(300)); if !Task.isCancelled { asked = q.trimmingCharacters(in: .whitespaces) } }.onAppear { typing = q.isEmpty }
      if !asked.isEmpty {
        Filters(all: [("", "Everything"), ("message", "Messages"), ("email", "Emails"), ("event", "Events"), ("meeting", "Meetings"), ("note", "Notes"), ("page", "Web"), ("post", "Posts"), ("photo", "Photos")], on: $kind)
        Load(path: "find", query: ["q": asked, "kind": kind.isEmpty ? nil : kind]) { d in
          if !d.people.list.isEmpty { Heading("People"); VStack(spacing: 0) { Lines(d.people.list, pad: 7) { PersonLine(id: $0.id.int, name: $0.name.str, about: $0.company.text) } }.padding(.horizontal, 14).panel() }
          if !d.days.list.isEmpty { Heading("Journal"); VStack(spacing: 0) { Lines(d.days.list) { x in Button { app.open(.journal(x.day.str)) } label: { VStack(alignment: .leading) { Text(Day.long(x.day.str)).fontWeight(.semibold); Text(marked(x.snippet.str)).soft().lineLimit(2) } }.buttonStyle(.quiet) } }.padding(.horizontal, 14).panel() }
          if !d.pages.list.isEmpty { Heading("Notes"); VStack(spacing: 0) { Lines(d.pages.list) { x in Button { if let i = x.id.int { app.open(.note(i)) } } label: { VStack(alignment: .leading) { Text(x.title.str).fontWeight(.semibold); Text(marked(x.snippet.str)).soft().lineLimit(2) } }.buttonStyle(.quiet) } }.padding(.horizontal, 14).panel() }
          if d.hits.list.isEmpty && d.people.list.isEmpty && d.days.list.isEmpty && d.pages.list.isEmpty { Empty("Nothing found. Try other words.").panel() }
          if !d.hits.list.isEmpty { Heading("Found"); VStack(spacing: 0) { Lines(talks(d.hits.list)) { Talk(all: $0) } }.padding(.horizontal, 14).panel() }
        }
      }
    }
  }
}
private func query(_ q: String, _ kind: String) -> String { var c = URLComponents(); c.queryItems = [URLQueryItem(name: "q", value: q)] + (kind.isEmpty ? [] : [URLQueryItem(name: "kind", value: kind)]); return c.percentEncodedQuery ?? "" }
/// Emails with the same title and the same people are one conversation, and go together where the first of them was.
func talks(_ hits: [J]) -> [[J]] {
  var out: [[J]] = [], at: [String: Int] = [:]
  for h in hits {
    let t = topic(h.title.str), who = h.people.list.map(\.id.str).sorted().joined(separator: ","); guard h.kind.str == "email", !t.isEmpty, !who.isEmpty else { out.append([h]); continue }
    if let i = at[t + "\n" + who] { out[i].append(h) } else { at[t + "\n" + who] = out.count; out.append([h]) }
  }
  return out
}
/// One conversation: its best match, and how many more there are.
struct Talk: View {
  @Environment(\.paint) private var p; let all: [J]; @State private var open = false
  var body: some View {
    VStack(alignment: .leading, spacing: 8) {
      Hit(h: all[0])
      if all.count > 1 {
        Button { withAnimation(.snappy) { open.toggle() } } label: { HStack(spacing: 6) { Text(open ? "Show one" : "\(all.count) emails"); Image(systemName: "chevron.down").font(.system(size: 11, weight: .semibold)).rotationEffect(.degrees(open ? 180 : 0)) } }.buttonStyle(.smallPill).accessibilityLabel(open ? "Show one email" : "\(all.count) emails in this conversation")
        if open { Lines(Array(all.dropFirst())) { Hit(h: $0) }.padding(.leading, 12).overlay(alignment: .leading) { Capsule().fill(p.line).frame(width: 2) } }
      }
    }
  }
}
struct Hit: View {
  @Environment(Sauron.self) private var app; @Environment(\.openURL) private var web; let h: J
  var body: some View {
    Button { guard let r = h.ref.int else { return }; switch h.kind.str { case "message": app.open(.chat(r, h.people.list.first?.name.str ?? h.title.str)); case "email": app.open(.email(r)); case "event", "meeting": app.open(.event(r)); default: if let u = h.url.text.flatMap(URL.init), ["http", "https"].contains(u.scheme) { web(u) } } } label: { VStack(alignment: .leading, spacing: 2) { HStack { Text(h.title.text ?? "No title").fontWeight(.semibold).lineLimit(1); Spacer(); Text(Day.ago(h.at.date)).soft() }; Text(marked((h.mine.on ? "You: " : "") + (h.kind.str == "email" ? gist(h.snippet.str) : flat(h.snippet.str)))).soft().lineLimit(h.kind.str == "email" ? 1 : 3).multilineTextAlignment(.leading); Text([appName(h.source.str), h.people.list.isEmpty ? nil : h.people.list.map(\.name.str).joined(separator: ", ")].compactMap { $0 }.joined(separator: " \u{b7} ")).soft(12).lineLimit(1) } }.buttonStyle(.quiet)
  }
}
/// Go anywhere, find someone, or ask. Cmd K on a Mac.
struct QuickFind: View {
  @Environment(Sauron.self) private var app; @Environment(\.dismiss) private var close; @State private var q = ""; @State private var people: [J] = []; @FocusState private var typing: Bool
  var body: some View {
    NavigationStack { List {
      ForEach(people, id: \.id) { x in Button { close(); if let i = x.id.int { app.open(.person(i)) } } label: { HStack { Face(id: x.id.int, name: x.name.str, size: 30); Text(x.name.str) } } }
      if q.isEmpty, !app.lately.isEmpty { Section("Lately") { ForEach(app.lately, id: \.self) { recent($0) } } }
      ForEach(Page.shown.filter { q.isEmpty || $0.name.localizedCaseInsensitiveContains(q) }) { x in Button { close(); app.go(x) } label: { Label(x.name, systemImage: x.icon) } }
      if !q.isEmpty { Button { close(); app.question = q; app.go(.ask) } label: { Label("Ask: \(q)", systemImage: "bubble.left") }; Button { close(); app.do("reminders/add", ["title": q], "Reminder added.") } label: { Label("Remind me: \(q)", systemImage: "bell") } }
    }.searchable(text: $q, placement: placement, prompt: "Go to, find, ask or remind").toolbar { ToolbarItem(placement: .cancellationAction) { Button("Close") { close() } } }.navigationTitle("Go to") }.frame(minWidth: 460, minHeight: 440)
      .task(id: q) { try? await Task.sleep(for: .milliseconds(160)); guard !Task.isCancelled else { return }; people = q.count < 2 ? [] : Array(((try? await app.client.get("people", ["q": q, "show": "all"]))?.people.list ?? []).prefix(6)) }
  }
  @ViewBuilder private func recent(_ s: String) -> some View {
    let bits = s.components(separatedBy: "\n")
    if let x = Page(rawValue: bits[0].replacingOccurrences(of: "page:", with: "")) { Button { close(); app.go(x) } label: { Label(x.name, systemImage: x.icon) } }
    else if bits.count > 1, let i = Int(bits[0].replacingOccurrences(of: "person:", with: "")) { Button { close(); app.open(.person(i)) } label: { HStack { Face(id: i, name: bits[1], size: 30); Text(bits[1]) } } }
  }
  private var placement: SearchFieldPlacement {
    #if os(iOS)
    .navigationBarDrawer(displayMode: .always)
    #else
    .automatic
    #endif
  }
}

/// One thing about every day, by week, month or year.
struct DaysView: View {
  @Environment(Sauron.self) private var app; @Environment(\.paint) private var p; let what: String; @State private var on = ""; @State private var by = "week"; @State private var to: String?; @State private var at: String?
  private let names = [("sleep", "Sleep"), ("steps", "Steps"), ("screen", "Mac screen time"), ("phone", "Phone screen time"), ("code", "Coding"), ("messages", "Messages"), ("sent", "Emails sent"), ("commits", "Commits"), ("songs", "Music")]
  private func words(_ v: Double) -> String { ["sleep", "screen", "phone", "code"].contains(on) ? hm(v * 60) : Int(v.rounded()).formatted() }
  var body: some View {
    Sheet(title: names.first { $0.0 == on }?.1 ?? "Charts", most: 1000) {
      Seg(all: names, on: $on); HStack { Seg(all: [("week", "Week"), ("month", "Month"), ("year", "Year")], on: $by); Spacer() }
      if !on.isEmpty { Load(path: "days", query: ["what": on, "by": by, "to": to]) { d in
        let rows: [(String, Double?)] = d.months.exists ? d.months.list.map { ($0[0].str, $0[1].num) } : d.days.list.map { ($0[0].str, $0[1].num) }, tint = p.colour(on)
        Card("chart.bar", at.flatMap { a in rows.first { $0.0 == a } }.map { "\($0.0.count == 7 ? $0.0 : Day.short($0.0)): \($0.1.map(words) ?? "nothing recorded")" } ?? "\(Day.dayMonth(d.from.str)) to \(Day.dayMonth(d.to.str))") {
          HStack(alignment: .firstTextBaseline) { Text(words(d.average.num ?? 0)).font(.system(size: 40, weight: .bold)).tracking(-1); Text("a day").foregroundStyle(p.soft) }
          Chart { ForEach(rows, id: \.0) { k, v in BarMark(x: .value("Day", k), y: .value("Value", v ?? 0)).foregroundStyle(k == at ? p.hot : tint).cornerRadius(5) }; if by != "year", let u = d.usual.num { RuleMark(y: .value("Usual", u)).lineStyle(StrokeStyle(lineWidth: 1.5, dash: [5, 4])).foregroundStyle(p.soft) } }
            .chartXSelection(value: $at).chartXAxis { AxisMarks(values: .automatic(desiredCount: by == "week" ? 7 : 6)) { v in AxisValueLabel { if let s = v.as(String.self) { Text(s.count == 7 ? Day.read(s + "-01")?.formatted(.dateTime.month(.abbreviated)) ?? "" : by == "week" ? Day.read(s)?.formatted(.dateTime.weekday(.abbreviated)) ?? "" : Day.dayMonth(s)).foregroundStyle(p.soft) } } } }.chartYAxis { AxisMarks { _ in AxisGridLine().foregroundStyle(p.line); AxisValueLabel().foregroundStyle(p.soft) } }.frame(height: 240)
          HStack { Button("Earlier", systemImage: "chevron.left") { to = Day.add(d.from.str, -1); at = nil }.buttonStyle(.smallPill); Spacer(); if to != nil { Button("Now") { to = nil; at = nil }.buttonStyle(.smallPill) } }
          if let u = d.usual.num, let a = d.average.num { Text("\(words(abs(a - u))) \(a > u ? "more" : "less") than usual.").soft() }
          if let b = d.best[0].text { Text("Most: \(words(d.best[1].num ?? 0)) on \(Day.short(b))").soft() }
        }
        if !d.nights.list.isEmpty && by == "week" { Card("moon", "When you slept") { ForEach(d.nights.list.reversed(), id: \.self) { n in HStack { Text(Day.short(n.day.str)).soft().frame(width: 92, alignment: .leading); GeometryReader { g in let a = part(n.start.date), b = part(n.end.date); Capsule().fill(p.track).overlay(alignment: .leading) { Capsule().fill(p.sleep).frame(width: max(4, g.size.width * (b - a))).offset(x: g.size.width * a) } }.frame(height: 9); Text("\(Day.time(n.start.date)) to \(Day.time(n.end.date))").soft(12).frame(width: 130, alignment: .trailing).lineLimit(1).minimumScaleFactor(0.8) } } } }
        if !d.most.list.isEmpty { Card("list.number", "Most") { let top = d.most.list.first?.value.num ?? 1; ForEach(d.most.list, id: \.self) { m in Button { if let i = m.id.int { app.open(.person(i)) } } label: { VStack(spacing: 5) { HStack { Text(m.name.str); Spacer(); Text(words(m.value.num ?? 0)).fontWeight(.semibold) }.font(.system(size: 14)); Bar(part: (m.value.num ?? 0) / max(0.01, top), colour: tint) } }.buttonStyle(.quiet) } } }
      } }
    }.onAppear { if on.isEmpty { on = what == "spending" ? "steps" : what } }.onChange(of: on) { to = nil; at = nil }.onChange(of: by) { to = nil; at = nil }
  }
  /// From six in the evening to noon.
  private func part(_ d: Date?) -> CGFloat { guard let d else { return 0 }; let c = Calendar.current.dateComponents([.hour, .minute], from: d), m = ((c.hour ?? 0) * 60 + (c.minute ?? 0) - 18 * 60 + 1440) % 1440; return min(1, CGFloat(m) / (18 * 60)) }
}

/// When the briefing and the check-in come, and what they open.
struct Pushes: View {
  @Environment(Sauron.self) private var app; @State private var d: J = .none; @State private var morning = Date.now; @State private var evening = Date.now; @State private var ready = false
  private let here = "sauron://open"
  var body: some View {
    VStack(spacing: 0) { if d.exists { Card("bell.badge", "Morning and evening") {
      time("Briefing", d.morning.text, $morning, "morning"); time("Check-in", d.evening.text, $evening, "evening")
      Toggle("Open them in this app", isOn: Binding { d.site.str == here } set: { on in save(["site": on ? here : app.client.base?.absoluteString ?? ""]) })
      Text("Needs this app on the phone that gets them. When it is off, they open the web page.").soft()
    } } }.task { await load() }
  }
  @ViewBuilder private func time(_ name: String, _ at: String?, _ on: Binding<Date>, _ key: String) -> some View {
    HStack { Toggle(name, isOn: Binding { at != nil } set: { w in save([key: w ? (key == "morning" ? "08:00" : "19:30") : ""]) }).fixedSize(); Spacer(); if at != nil { DatePicker(name, selection: on, displayedComponents: .hourAndMinute).labelsHidden().onChange(of: on.wrappedValue) { _, v in if ready { save([key: Self.write(v)]) } } } }
  }
  private static func write(_ d: Date) -> String { let c = Calendar.current.dateComponents([.hour, .minute], from: d); return String(format: "%02d:%02d", c.hour ?? 0, c.minute ?? 0) }
  private static func read(_ s: String) -> Date { let p = s.split(separator: ":").compactMap { Int($0) }; return Calendar.current.date(bySettingHour: p.first ?? 8, minute: p.last ?? 0, second: 0, of: .now) ?? .now }
  private func save(_ b: [String: Any?]) { Task { do { try await app.client.post("daily", b); await load(); app.say("Saved.") } catch { app.fail(error) } } }
  private func load() async { ready = false; guard let j = try? await app.client.get("daily") else { return }; if let m = j.morning.text { morning = Self.read(m) }; if let e = j.evening.text { evening = Self.read(e) }; d = j; try? await Task.sleep(for: .milliseconds(300)); ready = true }
}
struct SettingsView: View {
  @Environment(Sauron.self) private var app; @Environment(\.paint) private var p
  @AppStorage("scene") private var scene = Scenery.auto; @AppStorage("lock") private var lock = false
  var body: some View { Sheet(title: "Settings", most: 760) { inside } }
  @ViewBuilder private var inside: some View {
    Card("paintpalette", "Background") { Seg(all: Scenery.allCases.map { ($0, $0.rawValue.capitalized) }, on: $scene) }
    #if os(iOS)
    Card("faceid", "Lock") { Toggle("Ask for Face ID when it opens", isOn: $lock) }
    #endif
    Pushes()
    Load(path: "status") { s in
      let wrong = s.sources.list.filter { ["failing", "stale"].contains($0.status.str) || $0.notice.exists }
      Card("antenna.radiowaves.left.and.right", "Sources") {
        Text(wrong.isEmpty ? "All \(s.sources.list.filter { $0.live.on }.count) live sources are fine." : "\(plural(wrong.count, "source")) to look at.").fontWeight(.semibold)
        Lines(wrong, pad: 7) { x in VStack(alignment: .leading, spacing: 1) { Text("\(appName(x.source.str)) \(x.account.str)"); Text(x.notice.text ?? x.last_error.text ?? "Nothing since \(Day.ago(x.last_ok.date).lowercased())").font(.system(size: 14)).foregroundStyle(p.bad) } }
        DisclosureGroup("Every source") { Lines(s.sources.list, pad: 6) { x in HStack { VStack(alignment: .leading, spacing: 0) { Text(appName(x.source.str)); Text(x.account.str).soft(12) }; Spacer(); Text(x.live.on ? Day.ago(x.last_ok.date) : "A copy").soft() } } }
        Text("\((s.totals.records.int ?? 0).formatted()) records").soft()
      }
    }
    Card("server.rack", "This app") {
      LabeledContent("Address", value: app.client.base?.absoluteString ?? ""); LabeledContent("Sauron", value: app.client.version ?? ""); LabeledContent("App", value: Bundle.main.infoDictionary?["CFBundleShortVersionString"] as? String ?? "")
      Flow { if let u = app.client.base?.appending(path: "settings") { Link("Sources and alerts", destination: u).buttonStyle(.pill) }; Button("Sign out") { app.client.signOut() }.buttonStyle(.pill); Button("Change address") { app.client.signOut(); app.client.forget() }.buttonStyle(.pill) }
    }
  }
}
