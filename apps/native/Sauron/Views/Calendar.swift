import SwiftUI

/// What is being planned: a new event at a time, or changes to one.
struct Plan: Identifiable { let id = UUID(); var at = Date.now; var ref: Int?; var was: J = .none; var start: J = .none; var calendars: [J] = [] }

extension Sauron {
  /// Opens the form for an event, or asks to be allowed first when the calendar can only be read.
  func plan(at: Date = Plan.soon, ref: Int? = nil, start: J = .none) {
    Task { do {
      let all = try await client.get("calendar/calendars"), was = ref == nil ? J.none : try await client.get("calendar/event", ["ref": ref.map(String.init)])
      if ref != nil ? !was.can.on : all.calendars.list.isEmpty { if let n = ref != nil ? was.account.text : all.accounts.list.first?.name.text { allowing = Named(id: n) } else { say("Connect Google Calendar in Settings, in a browser, first.") } } else { planning = Plan(at: at, ref: ref, was: was, start: start, calendars: all.calendars.list) }
    } catch { fail(error) } }
  }
}
extension Plan {
  /// The next half hour.
  static var soon: Date { let c = Calendar.current, n = Date.now; return c.date(bySetting: .second, value: 0, of: c.nextDate(after: n, matching: DateComponents(minute: c.component(.minute, from: n) < 30 ? 30 : 0), matchingPolicy: .nextTime) ?? n) ?? n }
}

struct CalendarView: View {
  @Environment(Sauron.self) private var app; @Environment(\.paint) private var p; @Environment(\.wide) private var wide
  @AppStorage("calview") private var chosen = ""; @AppStorage("caloff") private var off = ""; @State private var day = Day.today; @State private var place = ScrollPosition()
  private let hour: CGFloat = 48, above: CGFloat = 8
  private var mode: String { chosen.isEmpty ? (wide ? "week" : "three") : chosen }
  private var days: [String] { switch mode { case "month": span(monday(first), 42); case "week": span(monday(day), 7); case "three": span(day, 3); default: [day] } }
  private var first: String { day.prefix(7) + "-01" }
  private func span(_ from: String, _ n: Int) -> [String] { (0..<n).map { Day.add(from, $0) } }
  private func monday(_ d: String) -> String { let w = Day.read(d).map { Calendar.current.component(.weekday, from: $0) } ?? 2; return Day.add(d, -((w + 5) % 7)) }
  private func name(_ e: J) -> String { e.calendar.text ?? e.account.str }
  private func colour(_ e: J) -> Color { hue(e.account.text ?? e.calendar.str) }
  private var hidden: Set<String> { Set(off.split(separator: "\n").map(String.init)) }
  private var title: String { if mode == "list" { return "Calendar" }; if mode == "week" || mode == "three" { return Day.span(days[0], days.last!, wide: wide) }; let d = Day.read(day) ?? .now; return mode == "day" ? (wide ? d.formatted(.dateTime.weekday(.wide).day().month(.wide)) : d.formatted(.dateTime.weekday(.abbreviated).day().month(.wide))) : d.formatted(.dateTime.month(.wide).year()) }

  var body: some View {
    VStack(alignment: .leading, spacing: 12) {
      HStack(alignment: .center) { Text(title).font(.system(size: wide ? 40 : 28, weight: .bold)).tracking(-0.8).lineLimit(1).minimumScaleFactor(0.7).accessibilityAddTraits(.isHeader); Spacer(); let new = Button("New event", systemImage: "plus") { app.plan(at: day == Day.today ? Plan.soon : at(day, 9 * 60)) }.buttonStyle(.main); if wide { new } else { new.labelStyle(.iconOnly) } }.frame(minHeight: 44)
      if wide { HStack(spacing: 6) { steps; Spacer(); switcher } } else { switcher.frame(maxWidth: .infinity, alignment: .leading); if mode != "list" { steps } }
      if mode == "list" { EventsList().frame(maxHeight: .infinity, alignment: .top) } else { Load(path: "calendar", query: ["from": days.first, "to": days.last]) { d in
        let all = d.events.list.filter { !hidden.contains(name($0)) }, names = Array(Set(d.events.list.map(name))).sorted(), colours = Dictionary(d.events.list.map { (name($0), colour($0)) }) { a, _ in a }
        VStack(alignment: .leading, spacing: 10) {
          if mode == "month" { month(all, d.today.str) } else { hours(all, d.today.str) }
          if names.count > 1 { Sideways { ForEach(names, id: \.self) { n in let on = !hidden.contains(n); Button { var h = hidden; if on { h.insert(n) } else { h.remove(n) }; off = h.sorted().joined(separator: "\n") } label: { Label { Text(n) } icon: { Image(systemName: on ? "checkmark.circle.fill" : "circle").foregroundStyle(.white, colours[n] ?? p.hot) } }.buttonStyle(Chip()).opacity(on ? 1 : 0.7).accessibilityAddTraits(on ? .isSelected : []) } } }
        }
      }.frame(maxHeight: .infinity, alignment: .top) }
    }.padding(.horizontal, wide ? 24 : 16).padding(.top, wide ? 8 : 2).padding(.bottom, wide ? 16 : 8).foregroundStyle(p.ink)
  }
  @ViewBuilder private var steps: some View {
    if mode != "list" { HStack(spacing: 6) { Button("Before", systemImage: "chevron.left") { move(-1) }.labelStyle(.iconOnly).buttonStyle(.smallPill); Button("Today") { day = Day.today }.buttonStyle(.smallPill); Button("After", systemImage: "chevron.right") { move(1) }.labelStyle(.iconOnly).buttonStyle(.smallPill) } }
  }
  private var switcher: some View { Seg(all: [("month", "Month"), ("week", "Week"), ("three", "3 days"), ("day", "Day"), ("list", "List")], on: Binding { mode } set: { chosen = $0 }).fixedSize(horizontal: wide, vertical: true) }
  /// Seven columns on a phone. Bigger words than 10 break in the middle there.
  private var tight: Bool { !wide && days.count >= 7 }
  private func at(_ d: String, _ minutes: Int) -> Date { Calendar.current.date(byAdding: .minute, value: minutes, to: Day.read(d) ?? .now) ?? .now }
  private func move(_ k: Int) { day = mode == "month" ? Day.read(first).flatMap { Calendar.current.date(byAdding: .month, value: k, to: $0) }.map(Day.write) ?? day : Day.add(day, k * (mode == "week" ? 7 : mode == "three" ? 3 : 1)) }
  private func show(_ e: J) { if let r = e.ref.int { app.open(.event(r)) } }
  private func whole(_ e: J) -> Bool { e.all_day.on || e["from"] != e.to }

  private func chip(_ e: J, _ d: String) -> some View {
    let c = colour(e), solid = whole(e) || !wide
    return Button { show(e) } label: { HStack(spacing: 5) {
      if !solid { Circle().fill(c).frame(width: 7, height: 7); Text(Day.time(e.at.date)).foregroundStyle(p.soft) }
      Text(e.title.text ?? "No title").fontWeight(.medium).lineLimit(1); Spacer(minLength: 0)
    }.font(.system(size: days.count == 1 && !wide ? 14 : tight ? 10 : 12)).foregroundStyle(solid ? .white : p.ink).padding(.horizontal, wide ? 6 : 3).padding(.vertical, 1.5).background(RoundedRectangle(cornerRadius: 5).fill(solid ? c : .clear)).overlay { if e.rsvp.str == "needsAction" { RoundedRectangle(cornerRadius: 5).strokeBorder(c, style: StrokeStyle(lineWidth: 1.5, dash: [3])) } } }.buttonStyle(.quiet)
  }
  private func month(_ all: [J], _ today: String) -> some View {
    let now = day.prefix(7), most = wide ? 4 : 3
    return VStack(spacing: 0) {
      HStack(spacing: 0) { ForEach(days.prefix(7), id: \.self) { Text(Day.read($0)?.formatted(.dateTime.weekday(.abbreviated)) ?? "").soft(12).frame(maxWidth: .infinity) } }.padding(.vertical, 7)
      ForEach(0..<6, id: \.self) { w in Rectangle().fill(p.line).frame(height: 1); HStack(spacing: 0) { ForEach(days[(w * 7)..<(w * 7 + 7)], id: \.self) { x in
        let on = all.filter { $0["from"].str <= x && $0.to.str >= x }.sorted { ($0.all_day.on ? 0 : 1, $0.at.str) < ($1.all_day.on ? 0 : 1, $1.at.str) }
        VStack(alignment: .leading, spacing: 2) {
          Button { day = x; chosen = "day" } label: { Text(String(Int(x.suffix(2)) ?? 0)).font(.system(size: 14, weight: .semibold)).foregroundStyle(x == today ? p.hotInk : p.ink).frame(width: 25, height: 25).background(Circle().fill(x == today ? p.hot : .clear)) }.buttonStyle(.quiet).accessibilityLabel(Day.long(x))
          ForEach(on.prefix(most), id: \.ref) { chip($0, x) }
          if on.count > most { Button("\(on.count - most) more") { day = x; chosen = "day" }.buttonStyle(.quiet).font(.system(size: 12)).foregroundStyle(p.soft) }
          Spacer(minLength: 0)
        }.padding(3).frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading).opacity(x.prefix(7) == now ? 1 : 0.45).overlay(alignment: .leading) { Rectangle().fill(p.line).frame(width: 1) }.contentShape(Rectangle()).onTapGesture(count: 2) { app.plan(at: at(x, 9 * 60)) }
      } }.frame(maxHeight: .infinity).clipped() }
    }.panel().clipShape(RoundedRectangle(cornerRadius: 22, style: .continuous))
  }

  private struct Lane: Identifiable { let e: J, a: Double, b: Double; var lane = 0, of = 1; var id: Int { e.ref.int ?? e.hashValue } }
  /// Events that overlap share the width, each beside the ones it meets.
  private func lanes(_ list: [J], _ x: String) -> [Lane] {
    let zero = Day.read(x) ?? .now, mins = { (d: Date?) in max(0, min(1440, (d ?? zero).timeIntervalSince(zero) / 60)) }; var out: [Lane] = [], group: [Lane] = [], until = 0.0
    let close = { var ends: [Double] = []; for i in group.indices { let k = ends.firstIndex { $0 <= group[i].a } ?? ends.count; if k == ends.count { ends.append(group[i].b) } else { ends[k] = group[i].b }; group[i].lane = k }; out += group.map { var l = $0; l.of = ends.count; return l }; group = [] }
    for l in list.map({ Lane(e: $0, a: mins($0.at.date), b: max(mins($0.at.date) + 25, mins($0.end_at.date ?? $0.at.date))) }).sorted(by: { ($0.a, -$0.b) < ($1.a, -$1.b) }) { if !group.isEmpty, l.a >= until { close(); until = 0 }; group.append(l); until = max(until, l.b) }
    close(); return out
  }
  private func hours(_ all: [J], _ today: String) -> some View {
    let side: CGFloat = 44, long = all.filter(whole), list = days
    return VStack(spacing: 0) {
      if list.count > 1 { HStack(spacing: 0) { Spacer().frame(width: side); ForEach(list, id: \.self) { x in Button { day = x; chosen = "day" } label: { VStack(spacing: 1) { Text(Day.read(x)?.formatted(.dateTime.weekday(wide || list.count == 3 ? .abbreviated : .narrow)) ?? "").soft(12); Text(String(Int(x.suffix(2)) ?? 0)).font(.system(size: 16, weight: .bold)).foregroundStyle(x == today ? p.hotInk : p.ink).frame(width: 30, height: 30).background(Circle().fill(x == today ? p.hot : .clear)) }.frame(maxWidth: .infinity) }.buttonStyle(.quiet).accessibilityLabel(Day.long(x)) } }.padding(.vertical, 7) }
      if !long.isEmpty { HStack(alignment: .top, spacing: 0) { Text("All day").soft(12).frame(width: side).padding(.top, 5); ForEach(list, id: \.self) { x in VStack(spacing: 2) { ForEach(long.filter { $0["from"].str <= x && $0.to.str >= x }.prefix(5), id: \.ref) { chip($0, x) } }.padding(.horizontal, 1).frame(maxWidth: .infinity) } }.padding(.vertical, 5) }
      Rectangle().fill(p.line).frame(height: 1)
      ScrollView { ZStack(alignment: .topLeading) {
        VStack(spacing: 0) { ForEach(0..<24, id: \.self) { h in HStack(alignment: .top, spacing: 0) { Text(h == 0 ? "" : at(list[0], h * 60).formatted(.dateTime.hour())).soft(12).frame(width: side - 6, alignment: .trailing).offset(y: -7); Spacer(minLength: 0) }.frame(height: hour, alignment: .top) } }
        HStack(spacing: 0) { Spacer().frame(width: side); ForEach(list, id: \.self) { x in column(x, all.filter { !whole($0) && $0["from"].str == x }, today) } }
      }.frame(height: hour * 24).padding(.top, above) }.scrollPosition($place).onAppear { begin(list, today) }.onChange(of: list) { begin(list, today) }
    }.panel().clipShape(RoundedRectangle(cornerRadius: 22, style: .continuous))
  }
  /// Starts a little above the hour, so its name is not cut in half.
  private func begin(_ list: [String], _ today: String) { place.scrollTo(y: max(0, above + CGFloat(start(list, today)) * hour - 12)) }
  private func start(_ list: [String], _ today: String) -> Int { list.contains(today) ? max(0, min(Calendar.current.component(.hour, from: .now) - 2, 7)) : 7 }
  private func column(_ x: String, _ list: [J], _ today: String) -> some View {
    GeometryReader { g in ZStack(alignment: .topLeading) {
      Path { b in for h in 0..<24 { b.move(to: CGPoint(x: 0, y: CGFloat(h) * hour)); b.addLine(to: CGPoint(x: g.size.width, y: CGFloat(h) * hour)) }; b.move(to: .zero); b.addLine(to: CGPoint(x: 0, y: g.size.height)) }.stroke(p.line)
      (x == today && days.count > 1 ? p.lift : Color.clear).contentShape(Rectangle()).onTapGesture { l in app.plan(at: at(x, Int(l.y / hour * 2) * 30)) }.accessibilityHidden(true)
      ForEach(lanes(list, x)) { l in let w = g.size.width / CGFloat(l.of), tall = CGFloat(l.b - l.a) / 60 * hour - 2
        Button { show(l.e) } label: { VStack(alignment: .leading, spacing: 1) { Text(l.e.title.text ?? "No title").fontWeight(.semibold).lineLimit(tall > 60 && !wide && days.count > 1 ? 3 : tall > 40 ? 2 : 1); if tall > 32, days.count < 7 || wide { Text(([Day.time(l.e.at.date)] + l.e.people.list.prefix(2).map(\.name.str)).joined(separator: ", ")).opacity(0.9).lineLimit(1) }; Spacer(minLength: 0) }.font(.system(size: days.count == 1 && !wide ? 14 : tight ? 10 : 12)).foregroundStyle(.white).padding(.horizontal, days.count > 1 && !wide ? 4 : 7).padding(.vertical, 3).frame(width: max(8, w - 3), height: tall, alignment: .topLeading).background(RoundedRectangle(cornerRadius: 7).fill(colour(l.e).opacity(l.e.rsvp.str == "needsAction" ? 0.45 : 1))).clipped() }.buttonStyle(.quiet).offset(x: w * CGFloat(l.lane) + 1, y: CGFloat(l.a) / 60 * hour)
      }
      if x == today { let m = CGFloat(Calendar.current.component(.hour, from: .now) * 60 + Calendar.current.component(.minute, from: .now)); Rectangle().fill(Color(0xff5a4e)).frame(height: 2).overlay(alignment: .leading) { Circle().fill(Color(0xff5a4e)).frame(width: 8, height: 8).offset(x: -4) }.offset(y: m / 60 * hour).allowsHitTesting(false) }
    } }.frame(maxWidth: .infinity)
  }
}

struct PlanForm: View {
  @Environment(Sauron.self) private var app; let plan: Plan
  @State private var title = ""; @State private var all = false; @State private var from = Date.now; @State private var to = Date.now; @State private var cal = ""; @State private var guests = ""; @State private var place = ""; @State private var notes = ""; @State private var meet = false; @State private var again = ""; @State private var set = false
  private func key(_ c: J) -> String { c.account.str + "\n" + c.id.str }
  private var asks: Bool { !guests.trimmingCharacters(in: CharacterSet(charactersIn: ", ")).isEmpty }
  var body: some View {
    Ask(title: plan.ref == nil ? "New event" : "Change event", go: asks ? (plan.ref == nil ? "Send invites" : "Tell guests") : "Save", ready: !title.trimmingCharacters(in: .whitespaces).isEmpty && (all ? Day.write(to) >= Day.write(from) : to > from)) {
      let f = DateFormatter(); f.locale = Locale(identifier: "en_US_POSIX"); f.dateFormat = "yyyy-MM-dd'T'HH:mm"; let c = cal.components(separatedBy: "\n")
      var b: [String: Any?] = ["title": title, "all_day": all, "start": all ? Day.write(from) : f.string(from: from), "end": all ? Day.write(to) : f.string(from: to), "zone": TimeZone.current.identifier, "place": place, "notes": notes, "guests": guests.trimmingCharacters(in: CharacterSet(charactersIn: ", \n"))]
      if let r = plan.ref { b["ref"] = r } else { b["account"] = c[0]; b["calendar"] = c.count > 1 ? c[1] : ""; b["meet"] = meet; if !again.isEmpty { b["repeat"] = again }; UserDefaults.standard.set(cal, forKey: "planwith") }
      guard let r = await app.act("calendar/save", b) else { return false }; let n = r.invited.int ?? 0; app.say(n > 0 ? "Saved, and \(plural(n, "person was", "people were")) \(plan.ref == nil ? "invited" : "told")." : "Saved."); return true
    } content: {
      Words("Lunch with Ann", text: $title).accessibilityLabel("What")
      Section { Toggle("All day", isOn: $all); DatePicker("Starts", selection: $from, displayedComponents: all ? .date : [.date, .hourAndMinute]); DatePicker("Ends", selection: $to, displayedComponents: all ? .date : [.date, .hourAndMinute]) }
      Section { AddressBox(label: "Guests, with commas", text: $guests); Words("Place", text: $place); if plan.ref == nil { Toggle("Google Meet link", isOn: $meet) } } footer: { if asks { Text("Google emails the guests \(plan.ref == nil ? "an invite" : "about the change").") } }
      if plan.ref == nil { Section { Picker("Calendar", selection: $cal) { ForEach(plan.calendars, id: \.self) { Text("\($0.name.str) (\($0.account.str))").tag(key($0)) } }; Picker("Repeats", selection: $again) { ForEach([("", "Never"), ("daily", "Every day"), ("weekly", "Every week"), ("fortnightly", "Every two weeks"), ("monthly", "Every month"), ("yearly", "Every year")], id: \.0) { Text($1).tag($0) } } } }
      Section { Words("Notes", text: $notes, axis: .vertical).lineLimit(3...10) } footer: { if plan.was.repeats.on { Text("This changes only this one, not the others in the series.") } }
    }.onChange(of: from) { a, b in if set { to = to.addingTimeInterval(b.timeIntervalSince(a)) } }
      .onAppear {
        guard !set else { return }; let e = plan.was; from = e.start.date ?? plan.at; to = e.end.date ?? from.addingTimeInterval(3600)
        if plan.ref != nil { title = e.title.str; all = e.all_day.on; place = e.place.str; notes = e.notes.str.replacingOccurrences(of: #"<br\s*/?>"#, with: "\n", options: [.regularExpression, .caseInsensitive]).replacingOccurrences(of: "<[^>]+>", with: "", options: .regularExpression); guests = e.guests.list.filter { !$0.me.on }.map { g in g.name.text.map { "\($0.filter { !"\",<>".contains($0) }) <\(g.email.str)>" } ?? g.email.str }.joined(separator: ", ") }
        else if plan.start.exists { let s = plan.start; title = s.title.str; all = s.all_day.on; to = from.addingTimeInterval(Double(s.minutes.int ?? 60) * 60); place = s.place.str; notes = s.notes.str; guests = s.guests.str }
        let last = UserDefaults.standard.string(forKey: "planwith") ?? ""; cal = plan.calendars.contains { key($0) == last } ? last : (plan.calendars.first { $0.main.on } ?? plan.calendars.first).map(key) ?? ""; Task { set = true }
      }
  }
}
/// Changing an event, answering an invite to it, or calling it off. Only shown for events in a Google calendar.
struct EventDoing: View {
  @Environment(Sauron.self) private var app; @Environment(\.dismiss) private var close; let ref: Int; @State private var d: J = .none; @State private var sure = false
  var body: some View {
    VStack(alignment: .leading, spacing: 0) { if d.exists { Flow(gap: 8) {
      Button("Change", systemImage: "pencil") { app.plan(ref: ref) }.buttonStyle(.pill)
      if let me = d.guests.list.first(where: { $0.me.on }), !d.mine.on { ForEach([("yes", "Going", "accepted"), ("maybe", "Maybe", "tentative"), ("no", "Not going", "declined")], id: \.0) { k, t, now in Button(t) { ready { _ = await app.act("calendar/answer", ["ref": ref, "answer": k], "Answered.") } }.buttonStyle(Pill(on: me.answer.str == now)).accessibilityAddTraits(me.answer.str == now ? .isSelected : []) } }
      if d.mine.on { Button("Call it off", role: .destructive) { ready { sure = true } }.buttonStyle(.pill) }
    } } }.task(id: app.turn) { if let j = try? await app.client.get("calendar/event", ["ref": String(ref)]) { d = j } }
      .confirmationDialog(d.guests.list.count > 1 ? "Call it off and tell the guests?" : "Call it off?", isPresented: $sure, titleVisibility: .visible) { Button("Yes, call it off", role: .destructive) { Task { if await app.act("calendar/remove", ["ref": ref], d.guests.list.count > 1 ? "Called off, and the guests were told." : "Called off.") != nil { close() } } } }
  }
  private func ready(_ then: @escaping () async -> Void) { if d.can.on { Task { await then() } } else { app.allowing = Named(id: d.account.str) } }
}
