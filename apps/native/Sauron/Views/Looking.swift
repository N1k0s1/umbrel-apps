import SwiftUI

/// Said when a page needs a newer Sauron than the one it is talking to.
struct TooOld: View { let e: String; var body: some View { Empty(e).panel() } }

struct TripsView: View {
  @Environment(Sauron.self) private var app; @Environment(\.paint) private var p
  var body: some View {
    Sheet(title: "Trips", under: "Put together from your flights.", most: 900) { Load(path: "trips") { d in
      let coming = d.trips.list.filter { ($0.end.text ?? $0.start.str) >= d.today.str }, past = d.trips.list.filter { ($0.end.text ?? $0.start.str) < d.today.str }
      if d.trips.list.isEmpty { Empty("No flights found yet. They come from your calendar and airline emails.").panel() }
      if !coming.isEmpty { Heading("Coming up"); list(coming.reversed(), d.today.str) }
      if !d.papers.list.isEmpty { Card("doc.badge.clock", "Dates that decide it") { Lines(d.papers.list, pad: 8) { x in HStack(alignment: .firstTextBaseline) { Text(Day.dayMonth(x.day.str)).soft().frame(width: 74, alignment: .leading); Text(x.title.str) } } } }
      if !past.isEmpty { Heading("Before"); list(past, d.today.str) }
    } }
  }
  private func list(_ all: [J], _ today: String) -> some View { VStack(spacing: 0) { Lines(all, pad: 12) { t in Button { app.open(.trip(t.id.str)) } label: { HStack(spacing: 14) { Image(systemName: Icon.trip).foregroundStyle(p.hot).frame(width: 34, height: 34).background(Circle().fill(p.lift)); VStack(alignment: .leading, spacing: 2) { Text(t.name.str).font(.system(size: 16, weight: .semibold)); Text(Day.short(t.start.str) + (t.end.text.map { " to \(Day.short($0))" } ?? "") + (t.start.str > today ? ", in \(plural(Calendar.current.dateComponents([.day], from: Day.read(today) ?? .now, to: Day.read(t.start.str) ?? .now).day ?? 0, "day"))" : "")).soft() }; Spacer(); Text(Day.read(t.start.str)?.formatted(.dateTime.year()) ?? "").soft() } }.buttonStyle(.quiet) } }.padding(.horizontal, 16).panel() }
}
struct TripView: View {
  @Environment(Sauron.self) private var app; @Environment(\.paint) private var p; let id: String
  var body: some View {
    Load(path: "trip", query: ["id": id]) { t in Sheet(title: t.name.str, under: Day.short(t.start.str) + (t.end.text.map { " to \(Day.short($0))" } ?? "") + (t.nights.int.map { ", \(plural($0, "night"))" } ?? ""), most: 900) {
      Card("airplane", "Flights") { ForEach(Array(t.legs.list.enumerated()), id: \.offset) { _, l in Ticket(l: l, today: t.today.str) } }
      if !t.pictures.list.isEmpty { Card("photo.on.rectangle", "Photos") { Album(all: t.pictures.list) } }
      let facts: [(String, String, String)] = [(t.photos.int ?? 0) > 0 ? ("photo", "Photos", t.photos.int!.formatted()) : nil, t.steps.int.map { ("figure.walk", "Steps", $0.formatted()) }, t.sleep.num.map { ("moon", "Sleep a night", hm($0 * 60)) }, t.spent.list.isEmpty ? nil : ("creditcard", "Spent", t.spent.list.map { cash($0.total.num ?? 0, $0.currency.str) }.joined(separator: ", "))].compactMap { $0 } + t.paid.list.map { ("airplane", "Flights, booking \($0.booking.str)", cash($0.total.num ?? 0, $0.currency.str)) }
      if !facts.isEmpty { Card("sum", "In numbers") { ForEach(facts, id: \.1) { i, k, v in HStack { Label(k, systemImage: i); Spacer(); Text(v).fontWeight(.semibold) } } } }
      if !t.events.list.isEmpty { Card("calendar", "What was on") { Lines(t.events.list, pad: 7) { e in Button { if let r = e.ref.int { app.open(.event(r)) } } label: { HStack(alignment: .firstTextBaseline) { Text(Day.dayMonth(e.day.str)).soft().frame(width: 60, alignment: .leading); Text(e.title.str).multilineTextAlignment(.leading) } }.buttonStyle(.quiet) } } }
      if !t.places_seen.list.isEmpty { Card("mappin.and.ellipse", "Where you took photos") { Lines(t.places_seen.list, pad: 6) { x in HStack { Text(x.name.str); Spacer(); Text(plural(x.n.int ?? 0, "photo")).soft() } } } }
      if !t.people.list.isEmpty { Card("person.2", "Who with") { Lines(t.people.list, pad: 6) { PersonLine(id: $0.id.int, name: $0.name.str) } } }
      if !t.bought.list.isEmpty { Card("bag", "Bought") { Lines(t.bought.list, pad: 7) { b in HStack { VStack(alignment: .leading, spacing: 0) { Text(b.vendor.str).fontWeight(.medium); Text(Day.dayMonth(b.day.str)).soft() }; Spacer(); Text(cash(b.total.num ?? 0, b.currency.str)).fontWeight(.semibold) } } } }
      if !t.mail.list.isEmpty { Card("envelope", "Bookings") { Lines(t.mail.list, pad: 7) { m in Button { if let r = m.ref.int { app.open(.email(r)) } } label: { Text(m.title.str).multilineTextAlignment(.leading) }.buttonStyle(.quiet) } } }
      if !t.journal.list.isEmpty { Card("book.closed", "In your journal") { Lines(t.journal.list) { j in Button { app.open(.journal(j.day.str)) } label: { VStack(alignment: .leading) { Text(Day.long(j.day.str)).fontWeight(.semibold); Text(j.body.str).soft().lineLimit(4).multilineTextAlignment(.leading) } }.buttonStyle(.quiet) } } }
    } }
  }
}

struct SavedView: View {
  @Environment(Sauron.self) private var app; @Environment(\.paint) private var p; @State private var q = ""; @State private var asked = ""; @AppStorage("shelf") private var shelf = "best"; @State private var extra: [J] = []; @State private var done = false
  var body: some View {
    let _ = (extra, done) // Read here so the page redraws whichever answer comes first. See NotesView.
    Sheet(title: "Saved posts", under: "What you saved on Instagram.", most: 1000) {
      Box("Search what you saved", text: $q).autocorrectionDisabled().task(id: q) { try? await Task.sleep(for: .milliseconds(280)); if !Task.isCancelled { asked = q.trimmingCharacters(in: .whitespaces) } }
      Load(path: "saved", query: ["q": asked.isEmpty ? nil : asked, "shelf": shelf.isEmpty ? nil : shelf]) { d in
        let shelves = d.shelves.list, left = (d.n.int ?? 0) - (d.sorted.int ?? 0), first = d.posts.list
        if !shelves.isEmpty { Filters(all: shelves.map { ($0.id.str, "\($0.name.str) \(($0.n.int ?? 0).formatted())") } + [("", "All")], on: $shelf) }
        Text((!asked.isEmpty ? plural(first.count, "post") : shelf.isEmpty || shelves.isEmpty ? "\((d.n.int ?? 0).formatted()) saved. A few to come back to today:" : "The best first, in a new order each day. Sorted from the captions, so some will be wrong.") + (d.sorted.int ?? 0 > 0 && left > 0 ? " Still sorting: \(left.formatted()) to go." : "")).soft().backed()
        if first.isEmpty { Empty(asked.isEmpty ? "Nothing on this shelf." : "Nothing saved with those words.").panel() }
        LazyVGrid(columns: [GridItem(.adaptive(minimum: 280), spacing: 14)], spacing: 14) { ForEach(first + extra, id: \.ref) { x in post(x, shelves) } }
        if asked.isEmpty, !shelf.isEmpty, first.count >= 48, !done { Button("Show more") { Task { if let m = try? await app.client.get("saved", ["shelf": shelf, "from": String(first.count + extra.count)]) { extra += m.posts.list; done = m.posts.list.count < 48 } } }.buttonStyle(.pill).frame(maxWidth: .infinity) }
      }.onChange(of: shelf) { extra = []; done = false }.onChange(of: asked) { extra = [] }
    }
  }
  private func post(_ x: J, _ shelves: [J]) -> some View {
    VStack(alignment: .leading, spacing: 6) {
      let words = VStack(alignment: .leading, spacing: 5) { HStack(alignment: .firstTextBaseline) { Text(x.about.text ?? x.who.str).font(.system(size: 16, weight: .semibold)).lineLimit(2).multilineTextAlignment(.leading); Spacer(); Image(systemName: "arrow.up.right").font(.system(size: 12)).foregroundStyle(p.soft) }; if x.about.exists { Text(x.who.str).soft(12).lineLimit(1) }; Text(x["text"].text ?? "No caption").soft().lineLimit(5).multilineTextAlignment(.leading) }.frame(maxWidth: .infinity, alignment: .leading)
      if let u = URL(string: x.url.str) { Link(destination: u) { words }.buttonStyle(.quiet) } else { words }
      Spacer(minLength: 0)
      HStack { Text("Saved \(Day.ago(x.at.date).lowercased())").soft(12); Spacer(); if x.shelf.exists { Menu("Move") { ForEach(shelves.filter { $0.id.str != "best" && $0.id != x.shelf }, id: \.id) { s in Button(s.name.str) { app.do("saved/move", ["ref": x.ref.int, "shelf": s.id.str], "Moved to \(s.name.str).") } } }.menuStyle(.button).buttonStyle(.quiet).foregroundStyle(p.hot).font(.system(size: 14, weight: .medium)).fixedSize() } }
    }.padding(16).frame(maxWidth: .infinity, minHeight: 120, alignment: .topLeading).panel(18)
  }
}

/// A month of one part of life, written up to edit and send.
struct ReportView: View {
  @Environment(Sauron.self) private var app; @Environment(\.paint) private var p
  @AppStorage("report") private var area = ""; @State private var month = String(Day.add(Day.today, -10).prefix(7)); @State private var words = ""; @State private var wrong: String?; @State private var busy = true; @State private var editing = false; @FocusState private var typing: Bool
  var body: some View {
    Sheet(title: "Monthly report", under: "Written from your meetings, commits and coding time. Change anything, then copy it.", most: 900, side: { if !words.isEmpty { HStack { Button("Copy", systemImage: "doc.on.doc") { copyFormatted(words); app.say("Copied, with its formatting.") }.buttonStyle(.main); Button(editing ? "Done" : "Edit", systemImage: editing ? "checkmark" : "pencil") { editing.toggle(); typing = editing }.buttonStyle(.pill); ShareLink(item: words) { Label("Share", systemImage: "square.and.arrow.up") }.buttonStyle(.pill) } } }) {
      Seg(all: app.areas.map { ($0.id.str, $0.name.str) }, on: $area)
      HStack { Button("Month before", systemImage: "chevron.left") { move(-1) }.labelStyle(.iconOnly).buttonStyle(.smallPill); Text(Day.read(month + "-01")?.formatted(.dateTime.month(.wide).year()) ?? month).font(.system(size: 14, weight: .semibold)).backed(); Button("Month after", systemImage: "chevron.right") { move(1) }.labelStyle(.iconOnly).buttonStyle(.smallPill).disabled(month >= Day.today.prefix(7)) }
      if let wrong { Empty(wrong).panel() } else if busy { ProgressView().frame(maxWidth: .infinity).padding(40) } else if !editing { Written(text: words).frame(maxWidth: .infinity, alignment: .leading).padding(18).panel() } else { TextEditor(text: $words).font(.system(size: 16)).scrollContentBackground(.hidden).focused($typing).frame(minHeight: 520).padding(16).panel() }
    }.toolbar { Done { typing = false } }.onAppear { if area.isEmpty { area = app.areas.first?.id.str ?? "" } }
      .task(id: "\(area)\(month)\(app.areas.count)") { if area.isEmpty { area = app.areas.first?.id.str ?? ""; return }; busy = true; do { words = try await app.client.get("report", ["for": area, "month": month])["text"].str; wrong = nil } catch { if !(error is CancellationError) { wrong = error.localizedDescription } }; busy = false }
  }
  private func move(_ n: Int) { month = Day.read(month + "-01").flatMap { Calendar.current.date(byAdding: .month, value: n, to: $0) }.map { String(Day.write($0).prefix(7)) } ?? month }
}
