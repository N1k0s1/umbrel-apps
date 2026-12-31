import Charts
import SwiftUI

struct HomeView: View {
  @Environment(Sauron.self) private var app; @Environment(\.paint) private var p; @Environment(\.wide) private var wide
  @State private var question = ""
  var body: some View {
    let hour = Calendar.current.component(.hour, from: .now)
    Sheet(title: hour < 5 || hour >= 17 ? "Good evening." : hour < 12 ? "Good morning." : "Good afternoon.", under: Date.now.formatted(.dateTime.weekday(.wide).day().month(.wide)), side: {
      HStack { TextField("Ask anything about your life", text: $question).textFieldStyle(Field()).frame(maxWidth: wide ? 300 : .infinity).onSubmit(ask); Button("Ask", systemImage: "arrow.up", action: ask).labelStyle(.iconOnly).buttonStyle(.main) }
    }) {
      QuickLinks()
      Load(path: "home") { h in
        VStack(spacing: 16) {
          Row { WorthCard(); WeekCard(h: h).frame(width: wide ? 400 : nil) }
          Row { if !h.metrics.list.isEmpty { RingsCard(h: h) }; if h.sleep.exists && !h.sleep.old.on { SleepCard(s: h.sleep, today: h.today.str) }; if h.spending.exists { SpendingCard(s: h.spending) } }
          Row { GoalsCard(); PastCard(day: h.today.str) }
          Row { TouchCard(h: h).frame(width: wide ? 340 : nil); YearCard(h: h) }
          Row { if h.screen.exists && !h.screen.old.on { ScreenCard(s: h.screen).frame(width: wide ? 340 : nil) }; NumbersCard(t: h.totals) }
        }
      }
    }
  }
  private func ask() { app.question = question.trimmingCharacters(in: .whitespaces); question = ""; app.go(.ask) }
}

struct QuickLinks: View {
  @Environment(Sauron.self) private var app; @Environment(\.openURL) private var open
  @State private var links: [J] = []
  var body: some View {
    ScrollView(.horizontal) { HStack(spacing: 8) {
      Button("Briefing", systemImage: "sun.horizon") { app.go(.briefing) }.buttonStyle(Chip()); Button("Write", systemImage: "square.and.pencil") { app.outline = true; app.go(.journal) }.buttonStyle(Chip())
      ForEach(links, id: \.self) { l in Button(l.title.str) { if let u = URL(string: l.url.str) { open(u) } }.buttonStyle(Chip()) }
      Button(links.isEmpty ? "Add your links" : "Edit", systemImage: "slider.horizontal.3") { app.go(.links) }.buttonStyle(Chip())
    }.padding(.vertical, 2) }.scrollIndicators(.hidden).scrollClipDisabled().task(id: app.turn) { if let l = try? await app.client.get("links/saved") { links = l.list } }
  }
}
struct Chip: ButtonStyle { @Environment(\.paint) private var p; func makeBody(configuration c: Configuration) -> some View { c.label.font(.system(size: 14, weight: .semibold)).lineLimit(1).frame(maxWidth: 240).fixedSize().padding(.horizontal, 15).frame(height: 40).background(Capsule().fill(p.solid)).overlay(Capsule().strokeBorder(p.line)).opacity(c.isPressed ? 0.6 : 1) } }

/// What needs doing, with the ways to deal with it.
struct WorthCard: View {
  @Environment(Sauron.self) private var app; @Environment(\.paint) private var p
  @State private var most = 5
  private let looks = ["mail": "arrowshape.turn.up.left", "text": "message", "promise": "hand.raised", "waiting": "hourglass", "birthday": "gift", "money": "creditcard", "health": "moon", "source": "gearshape", "owed": "dollarsign.circle"]
  var body: some View {
    Card(icon: "sparkles", title: "Worth doing", tall: true, end: { Button("All email") { app.go(.replies) } }) {
      Load(path: "insights") { d in
        let all = d.insights.list
        if all.isEmpty { Empty("Nothing needs you right now. New things appear here by themselves.") }
        Lines(Array(all.prefix(most)), pad: 9) { x in
          HStack(spacing: 12) {
            Button { open(x) } label: { HStack(spacing: 12) {
              Image(systemName: looks[x.kind.str] ?? "sparkles").font(.system(size: 14)).foregroundStyle(p.hot).frame(width: 34, height: 34).background(Circle().fill(p.lift))
              VStack(alignment: .leading, spacing: 2) { Text(x.title.str).font(.system(size: 15, weight: .semibold)).multilineTextAlignment(.leading); let a = about(x, d.today.str); if !a.isEmpty { Text(a).soft().lineLimit(1) } }; Spacer(minLength: 0)
            } }.buttonStyle(.quiet)
            Menu { Button("Tomorrow at 8", systemImage: "moon") { mark(x, "snooze") }; Button("Not useful", systemImage: "xmark") { mark(x, "gone") }; if x.kind.str != "source" { Button("Remind me", systemImage: "bell") { app.do("reminders/add", ["title": x.title.str, "person": x.person.id.int, "due": Day.add(Day.today, 1)], "Reminder added for tomorrow.") } } } label: { Image(systemName: "ellipsis").frame(width: 30, height: 34) }.menuStyle(.button).buttonStyle(.quiet).menuIndicator(.hidden).fixedSize()
            Tick(on: false, label: "Done: \(x.title.str)") { mark(x, "done") }
          }
        }
        if all.count > most { Button("Show \(min(10, all.count - most)) more") { most += 10 }.buttonStyle(.smallPill) }
      }
    }
  }
  private func about(_ x: J, _ today: String) -> String {
    let due = x.due.text.map { $0 < today ? "was due \(Day.short($0))" : $0 == today ? "today" : "by \(Day.short($0))" }
    return [x.kind.str == "birthday" ? nil : x.person.name.text, x.detail.text == x.title.text ? nil : x.detail.text, due].compactMap { $0 }.joined(separator: " \u{b7} ")
  }
  private func open(_ x: J) { if let u = x.url.text, u.hasPrefix("/") { app.open(address: u) } else if let id = x.person.id.int { app.open(.person(id)) } else if x.kind.str == "mail" { app.go(.replies) } }
  private func mark(_ x: J, _ what: String) {
    var body: [String: Any?] = ["key": x.key.str, "what": what]
    if what == "snooze" { let c = Calendar.current; body["until"] = Day.iso(c.date(bySettingHour: 8, minute: 0, second: 0, of: c.date(byAdding: .day, value: 1, to: .now)!)!) }
    app.do("insights/mark", body, what == "done" ? "Done." : what == "snooze" ? "Back tomorrow at 8am." : "You will not see that again.")
  }
}

struct EventLine: View {
  @Environment(Sauron.self) private var app; @Environment(\.paint) private var p; let e: J, day: String
  var body: some View {
    Button { if let r = e.ref.int { app.open(.event(r)) } } label: { HStack(alignment: .firstTextBaseline, spacing: 12) {
      Text(e.all_day.on ? "All day" : e["from"].str < day ? "Until \(Day.time(e.end_at.date))" : Day.time(e.at.date)).soft(14).frame(width: 74, alignment: .leading)
      VStack(alignment: .leading, spacing: 2) { Text(e.title.text ?? "No title").font(.system(size: 15, weight: .semibold)).multilineTextAlignment(.leading); if !e.people.list.isEmpty { Text("With " + e.people.list.map(\.name.str).joined(separator: ", ")).soft().lineLimit(1) } }; Spacer(minLength: 0)
    } }.buttonStyle(.quiet)
  }
}
struct DueLine: View {
  @Environment(Sauron.self) private var app; @Environment(\.paint) private var p; let r: J, today: String
  var body: some View {
    let late = r.day.str < today
    HStack(spacing: 12) { Text(late ? Day.dayMonth(r.day.str) : r.due.str.count > 10 ? Day.time(r.due.date) : "Today").font(.system(size: 14)).foregroundStyle(late ? p.bad : p.soft).frame(width: 74, alignment: .leading); Text(r.title.str).font(.system(size: 15)); Spacer(minLength: 0)
      if let k = r.key.text { Tick(on: false, label: r.title.str) { app.do("reminders/change", ["key": k, "patch": ["done": true]], "Ticked off.") } } }
  }
}
struct WeekCard: View {
  @Environment(Sauron.self) private var app; @Environment(\.paint) private var p; let h: J
  @State private var day: String?
  var body: some View {
    let today = h.today.str, on = day ?? today, events = h.events.list.filter { $0["from"].str <= on && $0.to.str >= on }.sorted { $0.all_day.on && !$1.all_day.on }, due = h.reminders.list.filter { on == today ? $0.day.str <= on : $0.day.str == on }
    Card(icon: "calendar", title: "Your week", tall: true, end: { Button("Open") { app.go(.events) } }) {
      ScrollViewReader { r in ScrollView(.horizontal) { HStack(spacing: 4) { ForEach(-7..<7, id: \.self) { n in
        let d = Day.add(today, n), busy = h.events.list.contains { $0["from"].str <= d && $0.to.str >= d } || h.reminders.list.contains { $0.day.str == d }
        Button { withAnimation(.snappy) { day = d } } label: { VStack(spacing: 4) { Text(Day.read(d)?.formatted(.dateTime.weekday(.abbreviated)) ?? "").font(.system(size: 12)); Text(Day.read(d)?.formatted(.dateTime.day()) ?? "").font(.system(size: 16, weight: .bold)).frame(width: 34, height: 34).background(Circle().fill(d == on ? p.hot : .clear)).foregroundStyle(d == on ? p.hotInk : p.ink); Circle().fill(busy ? p.soft : .clear).frame(width: 4, height: 4) }.frame(width: 44).opacity(n < 0 ? 0.65 : 1) }.buttonStyle(.quiet).id(n).accessibilityLabel(Day.long(d))
      } } }.scrollIndicators(.hidden).onAppear { r.scrollTo(0, anchor: .leading) } }
      if events.isEmpty && due.isEmpty { Empty(on < today ? "Nothing that day." : "Nothing planned.") }
      Lines(events, pad: 8) { EventLine(e: $0, day: on) }
      if !due.isEmpty { Text("Reminders").soft(); Lines(Array(due.prefix(6)), pad: 3) { DueLine(r: $0, today: today) } }
    }
  }
}
struct RingsCard: View {
  @Environment(Sauron.self) private var app; @Environment(\.paint) private var p; let h: J; @State private var full = false
  private let names = ["sleep": "Sleep", "steps": "Steps", "screen": "Screen", "code": "Coding"]
  private func value(_ k: String, _ v: Double) -> String { k == "steps" ? Int(v).formatted() : hm(k == "sleep" ? v * 60 : v) }
  var body: some View {
    Card("circle.circle", "Against a usual day", tall: true) {
      let m = h.metrics.list
      ZStack { ForEach(Array(m.enumerated()), id: \.offset) { i, x in let part = min(1, (x.value.num ?? 0) / max(0.001, x.usual.num ?? 1)); ZStack { Circle().stroke(p.track, lineWidth: 11); Circle().trim(from: 0, to: full ? part : 0).stroke(p.colour(x.key.str), style: StrokeStyle(lineWidth: 11, lineCap: .round)).rotationEffect(.degrees(-90)) }.padding(CGFloat(i) * 15 + 6) } }.frame(height: 150).frame(maxWidth: .infinity).onAppear { withAnimation(.easeOut(duration: 0.9)) { full = true } }
      ForEach(m, id: \.self) { x in Button { app.open(.days(x.key.str)) } label: { HStack { Circle().fill(p.colour(x.key.str)).frame(width: 9, height: 9); VStack(alignment: .leading, spacing: 0) { Text(names[x.key.str] ?? x.key.str); if x.day.str != h.today.str { Text(Day.short(x.day.str)).soft(12) } }; Spacer(); Text(value(x.key.str, x.value.num ?? 0)).fontWeight(.semibold); Text("vs \(value(x.key.str, x.usual.num ?? 0))").foregroundStyle(p.soft) }.font(.system(size: 14)) }.buttonStyle(.quiet) }
    }
  }
}
struct SleepCard: View {
  @Environment(Sauron.self) private var app; @Environment(\.paint) private var p; let s: J, today: String
  var body: some View {
    let hours = s.hours.num ?? 0, than = s.usual.num.map { Int(((hours - $0) * 60).rounded()) }
    Card(icon: "moon", title: "Sleep", tall: true, end: { Button(s.day.str == today ? "Last night" : Day.short(s.day.str)) { app.open(.days("sleep")) } }) {
      Spacer(minLength: 0)
      ZStack(alignment: .bottom) {
        Canvas { g, z in let c = CGPoint(x: z.width / 2, y: z.height - 6), r = min(z.width / 2 - 4, z.height - 10); for i in 0...60 { let a = Double.pi * (1 - Double(i) / 60); var l = Path(); l.move(to: CGPoint(x: c.x + cos(a) * r * 0.82, y: c.y - sin(a) * r * 0.82)); l.addLine(to: CGPoint(x: c.x + cos(a) * r, y: c.y - sin(a) * r)); g.stroke(l, with: .color(Double(i) / 60 <= hours / 10 ? p.sleep : p.track), style: StrokeStyle(lineWidth: 2.6, lineCap: .round)) } }.frame(height: 118)
        Text("\(Int(hours)):\(String(format: "%02d", Int((hours * 60).rounded()) % 60))").font(.system(size: 38, weight: .heavy, design: .monospaced))
      }
      HStack { side("Asleep", Day.time(s.start.date)); Spacer(); side("Awake", Day.time(s.end.date)); Spacer(); if let than { side("Than usual", abs(than) < 5 ? "The same" : "\(hm(Double(abs(than)))) \(than > 0 ? "more" : "less")") } }
    }
  }
  private func side(_ a: String, _ b: String) -> some View { VStack(alignment: .leading, spacing: 1) { Text(a).soft(); Text(b).font(.system(size: 14, weight: .semibold)) } }
}
struct SpendingCard: View {
  @Environment(Sauron.self) private var app; @Environment(\.paint) private var p; let s: J; @State private var at: String?
  var body: some View {
    let c = s.currency.str, week = s.week.num ?? 0, diff = week - (s.before.num ?? 0), picked = at.flatMap { a in s.days.list.first { $0[0].str == a } }
    Card(icon: "creditcard", title: "Spending", tall: true, end: { Button("Open") { app.go(.money) } }) {
      Text(cash(picked?[1].num ?? week, c, cents: false)).font(.system(size: 36, weight: .bold)).tracking(-1)
      Text(picked.map { Day.short($0[0].str) } ?? "last 7 days, \(abs(diff) < 1 ? "the same as" : "\(cash(abs(diff), c, cents: false)) \(diff < 0 ? "less" : "more") than") the 7 before").soft()
      Chart(s.days.list, id: \.self) { d in BarMark(x: .value("Day", d[0].str), y: .value("Spent", d[1].num ?? 0)).foregroundStyle(d[0].str == (at ?? s.days.list.last?[0].str) ? p.hot : p.soft.opacity(0.45)).cornerRadius(5) }.chartXSelection(value: $at).chartYAxis(.hidden).chartXAxis { AxisMarks { v in AxisValueLabel { if let d = v.as(String.self) { Text(Day.read(d)?.formatted(.dateTime.weekday(.narrow)) ?? "").foregroundStyle(p.soft) } } } }.frame(minHeight: 120)
    }
  }
}
struct GoalsCard: View {
  @Environment(Sauron.self) private var app
  var body: some View { Card(icon: "chart.line.uptrend.xyaxis", title: "Goals", tall: true, end: { Button("Open") { app.go(.goals) } }) { Load(path: "goals") { d in let open = d.goals.list.filter { !$0.done_at.exists }; if open.isEmpty { Button("Add your first goal") { app.go(.goals) }.buttonStyle(.pill).frame(maxWidth: .infinity).padding(.vertical, 20) }; Lines(Array(open.prefix(4))) { GoalRow(g: $0, areas: d.areas.list) } } } }
}
/// This day in the years before.
struct PastCard: View {
  @Environment(Sauron.self) private var app; let day: String
  var body: some View {
    Card(icon: "clock.arrow.circlepath", title: "On this day", tall: true, end: { Button("Journal") { app.go(.journal) } }) {
      Load(path: "journal/past", query: ["day": day]) { all in
        if all.list.isEmpty { Empty("Nothing from this day in other years.") }
        Lines(Array(all.list.prefix(4))) { r in Button { app.open(.journal(r.day.str)) } label: { VStack(alignment: .leading, spacing: 2) { Text("\(r.day.str.prefix(4)), \(plural(r.years.int ?? 0, "year")) ago").font(.system(size: 15, weight: .semibold)); Text(pastText(r)).soft().lineLimit(3).multilineTextAlignment(.leading) } }.buttonStyle(.quiet) }
      }
    }
  }
}
func pastText(_ r: J) -> String { r.body.text?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ([r.people.list.isEmpty ? nil : "Talked to " + r.people.list.map(\.str).joined(separator: ", ")] + r.events.list.map { $0.text } + [r.places.list.isEmpty ? nil : "At " + r.places.list.map(\.str).joined(separator: ", "), (r.photos.int ?? 0) > 0 ? plural(r.photos.int!, "photo") : nil]).compactMap { $0 }.joined(separator: " \u{b7} ") }

struct TouchCard: View {
  @Environment(Sauron.self) private var app; let h: J
  var body: some View {
    Card(icon: "bubble.left.and.bubble.right", title: "Keep in touch", tall: true, end: { Button((h.touch_due.int ?? 0) > 0 ? "\(h.touch_due.int!) due" : "Open") { app.go(.touch) } }) {
      if h.touch.list.isEmpty { Empty("You are in touch with everyone you usually talk to.") }
      Lines(h.touch.list) { x in PersonLine(id: x.id.int, name: x.name.str, about: (x.every.exists ? "Due. " : "") + (x.last_at.exists ? "\(Day.ago(x.last_at.date)), \(appName(x.last_source.str))" : "Never talked")) }
      ForEach(h.birthdays.list.prefix(3), id: \.self) { b in Label("\(b.name.str) \(b.turns.int.map { "turns \($0)" } ?? "has a birthday") \(b.day.str == h.today.str ? "today" : "on \(Day.short(b.day.str))")", systemImage: "gift").soft() }
    }
  }
}
struct PersonLine: View {
  @Environment(Sauron.self) private var app; let id: Int?, name: String; var about: String?
  var body: some View { Button { if let id { app.open(.person(id)) } } label: { HStack(spacing: 12) { Face(id: id, name: name); VStack(alignment: .leading, spacing: 1) { Text(name).font(.system(size: 15, weight: .semibold)).lineLimit(1); if let about, !about.isEmpty { Text(about).soft().lineLimit(1) } }; Spacer(minLength: 0) } }.buttonStyle(.quiet) }
}
/// A square for each of the last 365 days.
struct YearCard: View {
  @Environment(Sauron.self) private var app; @Environment(\.paint) private var p; let h: J; @State private var what = "messages"
  private let cols = ["messages": 1, "steps": 2, "sleep": 3, "spending": 4, "commits": 5]
  var body: some View {
    let col = cols[what]!, by = Dictionary(h.days.list.map { ($0[0].str, $0[col].num ?? 0) }) { a, _ in a }, known = by.values.filter { $0 > 0 }.sorted(), low = known.isEmpty ? 0 : known[Int(Double(known.count) * 0.05)], high = known.isEmpty ? 1 : known[min(known.count - 1, Int(Double(known.count) * 0.95))], tint = what == "messages" ? p.hot : p.colour(what)
    Card(icon: "square.grid.3x3", title: "Your last 12 months", tall: true, end: { Button("Open") { app.open(.days(what == "spending" ? "steps" : what)) } }) {
      Seg(all: [("messages", "Messages"), ("steps", "Steps"), ("sleep", "Sleep"), ("spending", "Spending"), ("commits", "Commits")], on: $what)
      ScrollView(.horizontal) {
        Canvas { g, _ in
          let first = Day.add(h.today.str, -364), lead = ((Day.read(first).map { Calendar.current.component(.weekday, from: $0) } ?? 2) + 5) % 7; var last = -9
          for i in 0..<365 { let d = Day.add(first, i), x = (i + lead) / 7, y = (i + lead) % 7, v = by[d] ?? 0; g.fill(Path(roundedRect: CGRect(x: x * 15, y: 18 + y * 15, width: 12, height: 12), cornerRadius: 3), with: .color(v > 0 ? tint.opacity(0.2 + max(0, min(1, (v - low) / max(0.0001, high - low))) * 0.8) : p.track.opacity(0.6)))
            if d.hasSuffix("-01"), x - last > 2 { g.draw(Text(Day.read(d)?.formatted(.dateTime.month(.abbreviated)) ?? "").font(.system(size: 11)).foregroundStyle(p.soft), at: CGPoint(x: x * 15, y: 6), anchor: .leading); last = x } }
        }.frame(width: 800, height: 124)
      }.scrollIndicators(.hidden).defaultScrollAnchor(.trailing)
      if let best = by.max(by: { $0.value < $1.value }), best.value > 0 { Text("Most: \(what == "sleep" ? hm(best.value * 60) : what == "spending" ? cash(best.value, h.spending.currency.str, cents: false) : Int(best.value).formatted()) on \(Day.short(best.key))").soft() }
    }
  }
}
struct ScreenCard: View { @Environment(Sauron.self) private var app; @Environment(\.paint) private var p; let s: J; var body: some View { Card(icon: "desktopcomputer", title: "Screen time", tall: true, end: { Button("\(hm(s.minutes.num ?? 0)), \(Day.short(s.day.str))") { app.open(.days("screen")) } }) { let top = s.apps.list.first?[1].num ?? 1; ForEach(s.apps.list, id: \.self) { a in VStack(spacing: 5) { HStack { Text(a[0].str); Spacer(); Text(hm(a[1].num ?? 0)).fontWeight(.semibold) }.font(.system(size: 14)); Bar(part: (a[1].num ?? 0) / max(1, top), colour: p.screen) } } } } }
struct NumbersCard: View {
  @Environment(Sauron.self) private var app; @Environment(\.paint) private var p; let t: J
  var body: some View {
    let steps = t.steps.num ?? 0, all: [(String, String, String?)] = [("Messages", (t.messages.int ?? 0).formatted(), "messages"), ("People talked to", (t.people.int ?? 0).formatted(), nil), ("Emails sent", (t.sent.int ?? 0).formatted(), "sent"), ("Steps", steps >= 1e6 ? String(format: "%.1fM", steps / 1e6) : Int(steps).formatted(), "steps"), ("Average sleep", t.sleep.num.map { hm($0 * 60) } ?? "None yet", "sleep"), ("Commits", (t.commits.int ?? 0).formatted(), "commits")]
    Card("sum", "The last 12 months in numbers", tall: true) { LazyVGrid(columns: [GridItem(.adaptive(minimum: 130), spacing: 10)], spacing: 10) { ForEach(all, id: \.0) { k, v, w in Button { if let w { app.open(.days(w)) } else { app.go(.people) } } label: { VStack(alignment: .leading, spacing: 2) { Text(k).soft().lineLimit(1); Text(v).font(.system(size: 24, weight: .bold)).tracking(-0.5) }.padding(13).frame(maxWidth: .infinity, alignment: .leading).background(RoundedRectangle(cornerRadius: 14).fill(p.lift)) }.buttonStyle(.quiet) } } }
  }
}

/// The day ahead: everything, or one part of life.
struct BriefingView: View {
  @Environment(Sauron.self) private var app; @Environment(\.paint) private var p; @Environment(\.wide) private var wide
  @State private var area = ""; @State private var areas: [J] = []
  var body: some View {
    Sheet(title: Day.long(Day.today), under: "Your briefing", most: 1000) {
      Seg(all: [("", "Everything")] + areas.map { ($0.id.str, $0.name.str) }, on: $area)
      Load(path: "briefing", query: ["for": area.isEmpty ? nil : area]) { b in
        let today = b.today.str
        VStack(spacing: 14) {
          if b.written.exists { WrittenCard(w: b.written, area: area) }
          if b.weather.exists { WeatherCard(w: b.weather) }
          if let one = b.one_thing.text { Card("sparkles", "You said today\u{2019}s one thing is") { Text(one).font(.system(size: 20, weight: .semibold)) } }
          if b.sleep.exists { Card("moon", "Last night") { Text("You slept \(hm((b.sleep.hours.num ?? 0) * 60)), from \(Day.time(b.sleep.start.date)) to \(Day.time(b.sleep.end.date)).") } }
          if !b.events.list.isEmpty { Card("calendar", "Today") { Lines(b.events.list, pad: 8) { EventLine(e: $0, day: today) } } }
          if !b.birthdays.list.isEmpty { Card("gift", "Birthdays") { Lines(b.birthdays.list, pad: 7) { x in Button { if let id = x.id.int { app.open(.person(id)) } } label: { HStack { Text(x.turns.int.map { "\(x.name.str) turns \($0)" } ?? x.name.str); Spacer(); Text(x.day.str == today ? "Today" : Day.short(x.day.str)).foregroundStyle(p.soft) } }.buttonStyle(.quiet) } } }
          if !b.reminders.list.isEmpty { Card(icon: "bell", title: "Due", end: { Button("All") { app.go(.reminders) } }) { Lines(b.reminders.list, pad: 3) { DueLine(r: $0, today: today) } } }
          said("arrowshape.turn.up.left", "Waiting for you to reply", b.reply.list, today); said("hand.raised", "You said you would", b.promised.list, today); said("hourglass", "Waiting on them", b.waiting.list, today)
          if !b.goals.list.isEmpty { Card(icon: "chart.line.uptrend.xyaxis", title: "Goals", end: { Button("All") { app.go(.goals) } }) { Lines(b.goals.list) { GoalRow(g: $0, areas: areas) } } }
          let emails = b.fresh.emails.int ?? 0
          if emails > 0 || !b.fresh.chats.list.isEmpty { Card("tray", "Since last night") { if emails > 0 { HStack { Text("Email"); Spacer(); Text(plural(emails, "email")).foregroundStyle(p.soft) } }; Lines(b.fresh.chats.list, pad: 7) { c in HStack { VStack(alignment: .leading, spacing: 0) { Text(c.name.str).lineLimit(1); Text(appName(c.source.str)).soft(12) }; Spacer(); Text(plural(c.n.int ?? 0, "message")).foregroundStyle(p.soft) } } } }
          let y = b.yesterday, numbers: [(String, String)] = [("Steps", y.steps.num.map { Int($0.rounded()).formatted() }), ("Phone", y.phone_minutes.num.map(hm)), ("Computer", y.screen_minutes.num.map(hm)), ("Coding", y.coding_minutes.num.map(hm)), ("Messages", y.messages.int.map { $0.formatted() })].compactMap { k, v in v.map { (k, $0) } }
          if !numbers.isEmpty { Card("chart.bar", "Yesterday") { Flow { ForEach(numbers, id: \.0) { Fact(name: $0.0, value: $0.1) } } } }
          if !b.written.exists && b.events.list.isEmpty && b.reminders.list.isEmpty && b.reply.list.isEmpty && b.promised.list.isEmpty { Empty("A clear day.").panel() }
        }.onAppear { areas = b.areas.list }.onChange(of: b) { areas = b.areas.list }
      }
    }
  }
  @ViewBuilder private func said(_ icon: String, _ title: String, _ all: [J], _ today: String) -> some View {
    if !all.isEmpty { Card(icon, title) { Lines(all, pad: 8) { x in Button { if let id = x.person.id.int { app.open(.person(id)) } else { app.go(.replies) } } label: { HStack { VStack(alignment: .leading, spacing: 2) { Text(x.title.str).font(.system(size: 15, weight: .medium)).multilineTextAlignment(.leading); let a = [x.person.name.text, x.due.text.map { $0 < today ? "was due \(Day.dayMonth($0))" : $0 == today ? "today" : "by \(Day.dayMonth($0))" }].compactMap { $0 }.joined(separator: " \u{b7} "); if !a.isEmpty { Text(a).soft() } }; Spacer(minLength: 0) } }.buttonStyle(.quiet) } } }
  }
}

struct Fact: View { let name: String, value: String; var body: some View { VStack(alignment: .leading, spacing: 1) { Text(name).soft(12); Text(value).font(.system(size: 16, weight: .semibold)).monospacedDigit() }.padding(.trailing, 14).accessibilityElement(children: .combine) } }

/// The briefing as something to read, and a way to change what goes in it.
struct WrittenCard: View {
  @Environment(Sauron.self) private var app; @Environment(\.paint) private var p
  let w: J, area: String
  @State private var editing = false
  var body: some View {
    let late = w.writing.on && (w.asked.date.map { Date.now.timeIntervalSince($0) > 360 } ?? false), busy = w.writing.on && !late
    Card(icon: "text.alignleft", title: "Your briefing", end: { Button("Edit") { editing = true }.accessibilityLabel("Edit what goes in this briefing") }) {
      if let t = w["body"].text { Written(text: t).lineSpacing(4) } else { Text(busy ? "It is being written. This takes a minute or two." : "It is written early each morning. You can also have it now.").foregroundStyle(p.soft) }
      HStack {
        Text(late ? "It has not been written yet. The machine that writes it may be off." : busy && w["body"].exists ? "Being written again." : w.at.exists ? "Written at \(Day.time(w.at.date))" : "").soft()
        Spacer(); if busy { ProgressView().controlSize(.small) } else { Button(w["body"].exists ? "Write it again" : "Write it now") { app.do("briefing/write", ["for": area]) }.buttonStyle(.smallPill) }
      }.frame(minHeight: 30)
    }.sheet(isPresented: $editing) { PromptForm(area: area) }
      // Looks again until it is done, for as long as it is on screen.
      .task(id: "\(area)|\(busy)") { while busy, !Task.isCancelled { try? await Task.sleep(for: .seconds(6)); if !Task.isCancelled { app.turn += 1 } } }
  }
}
struct PromptForm: View {
  @Environment(Sauron.self) private var app; let area: String
  @State private var words = ""; @State private var original = ""; @State private var name = ""
  var body: some View {
    Ask(title: name.isEmpty ? "Edit briefing" : "\(name) briefing", go: "Save", ready: !words.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty) {
      await app.act("briefing/prompt", ["for": area, "prompt": words], "Saved. It is being written again.") != nil
    } content: {
      Section { TextField("What to write", text: $words, axis: .vertical).lineLimit(8...30).accessibilityLabel("What to write") } footer: { Text("Say it the way you would to a person: what to start with, what to leave out, how long, and how it should sound. It can only use what Sauron has.") }
      if words != original, !original.isEmpty { Button("Put the original back") { words = original } }
    }.task { do { let j = try await app.client.get("briefing/prompt", ["for": area]); words = j.prompt.str; original = j.original.str; name = j.name.str } catch { app.fail(error) } }
  }
}
struct WeatherCard: View {
  @Environment(\.paint) private var p; let w: J
  static func icon(_ kind: String) -> String { switch kind { case "sun": "sun.max.fill"; case "partly": "cloud.sun.fill"; case "fog": "cloud.fog.fill"; case "rain": "cloud.rain.fill"; case "snow": "cloud.snow.fill"; case "storm": "cloud.bolt.rain.fill"; default: "cloud.fill" } }
  var body: some View {
    let t = w.today, now = w.now, next = w.tomorrow
    Card("cloud.sun", w.place.text.map { "Weather in \($0)" } ?? "Weather") {
      HStack(spacing: 14) {
        Image(systemName: Self.icon(now.kind.str)).symbolRenderingMode(.multicolor).font(.system(size: 34)).accessibilityHidden(true)
        Text("\(now.temp.int ?? 0)\u{b0}").font(.system(size: 42, weight: .bold)).tracking(-1)
        VStack(alignment: .leading, spacing: 1) { Text(now.words.str).fontWeight(.semibold); Text("\(t.low.int ?? 0)\u{b0} to \(t.high.int ?? 0)\u{b0} today").soft() }
      }
      Flow { Fact(name: "Rain", value: "\(t.rain.int ?? 0)%"); Fact(name: "Wind", value: "\(t.wind.int ?? 0) kn \(t["from"].str)"); Fact(name: "Gusts", value: "\(t.gusts.int ?? 0) kn"); Fact(name: "UV", value: "\(t.uv.int ?? 0)"); Fact(name: "Sunset", value: t.sunset.str) }
      ScrollView(.horizontal) { HStack(spacing: 18) { ForEach(w.hours.list, id: \.self) { h in VStack(spacing: 5) { Text(h.time.str).soft(12); Image(systemName: Self.icon(h.kind.str)).symbolRenderingMode(.multicolor).font(.system(size: 18)).frame(height: 22); Text("\(h.temp.int ?? 0)\u{b0}").fontWeight(.semibold); Text("\(h.rain.int ?? 0)%").soft(12); Text("\(h.wind.int ?? 0) kn").soft(12) }.accessibilityElement(children: .combine).accessibilityLabel("\(h.time.str), \(h.words.str), \(h.temp.int ?? 0) degrees, \(h.rain.int ?? 0)% rain, wind \(h.wind.int ?? 0) knots") } } }.scrollIndicators(.hidden)
      HStack(alignment: .firstTextBaseline) { Text("Tomorrow: \(next.words.str.lowercased()), \(next.low.int ?? 0)\u{b0} to \(next.high.int ?? 0)\u{b0}, wind to \(next.wind.int ?? 0) kn").soft(); Spacer(); Link("Open-Meteo", destination: URL(string: "https://open-meteo.com/")!).font(.system(size: 12)).foregroundStyle(p.soft) }
    }
  }
}
