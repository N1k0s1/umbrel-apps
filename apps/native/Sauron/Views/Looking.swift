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
      if !d.papers.list.isEmpty { Card("doc.badge.clock", "Dates that decide it") { Lines(d.papers.list, pad: 8) { x in HStack(alignment: .firstTextBaseline) { Text(Day.dayMonth(x.day.str)).soft(14).frame(width: 74, alignment: .leading); Text(x.title.str) } } } }
      if !past.isEmpty { Heading("Before"); list(past, d.today.str) }
    } }
  }
  private func list(_ all: [J], _ today: String) -> some View { VStack(spacing: 0) { Lines(all, pad: 12) { t in Button { app.open(.trip(t.id.str)) } label: { HStack(spacing: 14) { Image(systemName: "airplane").foregroundStyle(p.hot).frame(width: 34, height: 34).background(Circle().fill(p.lift)); VStack(alignment: .leading, spacing: 2) { Text(t.name.str).font(.system(size: 17, weight: .semibold)); Text(Day.short(t.start.str) + (t.end.text.map { " to \(Day.short($0))" } ?? "") + (t.start.str > today ? ", in \(plural(Calendar.current.dateComponents([.day], from: Day.read(today) ?? .now, to: Day.read(t.start.str) ?? .now).day ?? 0, "day"))" : "")).soft(14) }; Spacer(); Text(Day.read(t.start.str)?.formatted(.dateTime.year()) ?? "").soft() } }.buttonStyle(.quiet) } }.padding(.horizontal, 16).panel() }
}
struct TripView: View {
  @Environment(Sauron.self) private var app; @Environment(\.paint) private var p; let id: String
  var body: some View {
    Load(path: "trip", query: ["id": id]) { t in Sheet(title: t.name.str, under: Day.short(t.start.str) + (t.end.text.map { " to \(Day.short($0))" } ?? "") + (t.nights.int.map { ", \(plural($0, "night"))" } ?? ""), most: 900) {
      Card("airplane", "Flights") { Lines(t.legs.list) { l in VStack(alignment: .leading, spacing: 2) { Text("\(l["from"].str) to \(l.to.str)").fontWeight(.semibold); Text([l.number.text, l.at.date.map { "\(Day.short(Day.write($0))), \(Day.time($0))" + (l.end.date.map { " to \(Day.time($0))" } ?? "") }, l.booking.text.map { "booking \($0)" }].compactMap { $0 }.joined(separator: " \u{b7} ")).soft(14) } } }
      let facts: [(String, String, String)] = [(t.photos.int ?? 0) > 0 ? ("photo", "Photos", t.photos.int!.formatted()) : nil, t.steps.int.map { ("figure.walk", "Steps", $0.formatted()) }, t.sleep.num.map { ("moon", "Sleep a night", hm($0 * 60)) }, t.spent.list.isEmpty ? nil : ("creditcard", "Spent", t.spent.list.map { cash($0.total.num ?? 0, $0.currency.str) }.joined(separator: ", "))].compactMap { $0 }
      if !facts.isEmpty { Card("sum", "In numbers") { ForEach(facts, id: \.1) { i, k, v in HStack { Label(k, systemImage: i); Spacer(); Text(v).fontWeight(.semibold) } } } }
      if !t.events.list.isEmpty { Card("calendar", "What was on") { Lines(t.events.list, pad: 7) { e in Button { if let r = e.ref.int { app.open(.event(r)) } } label: { HStack(alignment: .firstTextBaseline) { Text(Day.dayMonth(e.day.str)).soft(14).frame(width: 60, alignment: .leading); Text(e.title.str).multilineTextAlignment(.leading) } }.buttonStyle(.quiet) } } }
      if !t.people.list.isEmpty { Card("person.2", "Who with") { Lines(t.people.list, pad: 6) { PersonLine(id: $0.id.int, name: $0.name.str) } } }
      if !t.bought.list.isEmpty { Card("bag", "Bought") { Lines(t.bought.list, pad: 7) { b in HStack { VStack(alignment: .leading, spacing: 0) { Text(b.vendor.str).fontWeight(.medium); Text(Day.dayMonth(b.day.str)).soft() }; Spacer(); Text(cash(b.total.num ?? 0, b.currency.str)).fontWeight(.semibold) } } } }
      if !t.mail.list.isEmpty { Card("envelope", "Bookings") { Lines(t.mail.list, pad: 7) { m in Button { if let r = m.ref.int { app.open(.email(r)) } } label: { Text(m.title.str).multilineTextAlignment(.leading) }.buttonStyle(.quiet) } } }
      if !t.journal.list.isEmpty { Card("book.closed", "In your journal") { Lines(t.journal.list) { j in Button { app.open(.journal(j.day.str)) } label: { VStack(alignment: .leading) { Text(Day.long(j.day.str)).fontWeight(.semibold); Text(j.body.str).soft(14).lineLimit(4).multilineTextAlignment(.leading) } }.buttonStyle(.quiet) } } }
    } }
  }
}

struct SavedView: View {
  @Environment(Sauron.self) private var app; @Environment(\.paint) private var p; @State private var q = ""; @State private var asked = ""
  var body: some View {
    Sheet(title: "Saved posts", under: "What you saved on Instagram.", most: 1000) {
      TextField("Search what you saved", text: $q).textFieldStyle(Field()).autocorrectionDisabled().task(id: q) { try? await Task.sleep(for: .milliseconds(280)); if !Task.isCancelled { asked = q.trimmingCharacters(in: .whitespaces) } }
      Load(path: "saved", query: ["q": asked.isEmpty ? nil : asked]) { d in
        Text(asked.isEmpty ? "\((d.n.int ?? 0).formatted()) saved. A few to come back to today:" : plural(d.posts.list.count, "post")).soft(14)
        if d.posts.list.isEmpty { Empty("Nothing saved with those words.").panel() }
        LazyVGrid(columns: [GridItem(.adaptive(minimum: 280), spacing: 14)], spacing: 14) { ForEach(d.posts.list, id: \.ref) { x in if let u = URL(string: x.url.str) { Link(destination: u) { post(x) }.buttonStyle(.quiet) } else { post(x) } } }
      }
    }
  }
  private func post(_ x: J) -> some View { VStack(alignment: .leading, spacing: 6) { HStack { Text(x.who.str).font(.system(size: 14, weight: .semibold)).lineLimit(1); Spacer(); Image(systemName: "arrow.up.right").font(.system(size: 12)).foregroundStyle(p.soft) }; Text(x["text"].text ?? "No caption").soft(14).lineLimit(6).multilineTextAlignment(.leading); Spacer(minLength: 0); Text("Saved \(Day.ago(x.at.date).lowercased())").soft(12) }.padding(16).frame(maxWidth: .infinity, minHeight: 120, alignment: .topLeading).panel(18) }
}

/// A month of one part of life, written up to edit and send.
struct ReportView: View {
  @Environment(Sauron.self) private var app; @Environment(\.paint) private var p
  @AppStorage("report") private var area = ""; @State private var month = String(Day.add(Day.today, -10).prefix(7)); @State private var words = ""; @State private var wrong: String?; @State private var busy = true; @FocusState private var typing: Bool
  var body: some View {
    Sheet(title: "Monthly report", under: "Written from your meetings, commits and coding time. Change anything, then copy it.", most: 900, side: { if !words.isEmpty { HStack { Button("Copy", systemImage: "doc.on.doc") { copy(words); app.say("Copied.") }.buttonStyle(.main); ShareLink(item: words) { Label("Share", systemImage: "square.and.arrow.up") }.buttonStyle(.pill) } } }) {
      Seg(all: app.areas.map { ($0.id.str, $0.name.str) }, on: $area)
      HStack { Button("Month before", systemImage: "chevron.left") { move(-1) }.labelStyle(.iconOnly).buttonStyle(.smallPill); Text(Day.read(month + "-01")?.formatted(.dateTime.month(.wide).year()) ?? month).fontWeight(.semibold); Button("Month after", systemImage: "chevron.right") { move(1) }.labelStyle(.iconOnly).buttonStyle(.smallPill).disabled(month >= Day.today.prefix(7)) }
      if let wrong { Empty(wrong).panel() } else if busy { ProgressView().frame(maxWidth: .infinity).padding(40) } else { TextEditor(text: $words).font(.system(size: 15)).scrollContentBackground(.hidden).focused($typing).frame(minHeight: 520).padding(16).panel() }
    }.toolbar { Done { typing = false } }.onAppear { if area.isEmpty { area = app.areas.first?.id.str ?? "" } }
      .task(id: "\(area)\(month)\(app.areas.count)") { if area.isEmpty { area = app.areas.first?.id.str ?? ""; return }; busy = true; do { words = try await app.client.get("report", ["for": area, "month": month])["text"].str; wrong = nil } catch { if !(error is CancellationError) { wrong = error.localizedDescription } }; busy = false }
  }
  private func move(_ n: Int) { month = Day.read(month + "-01").flatMap { Calendar.current.date(byAdding: .month, value: n, to: $0) }.map { String(Day.write($0).prefix(7)) } ?? month }
}
