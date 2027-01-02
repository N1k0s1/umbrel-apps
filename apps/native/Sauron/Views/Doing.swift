import SwiftUI

struct RemindersView: View {
  @Environment(Sauron.self) private var app; @Environment(\.paint) private var p
  @State private var show = "open"; @State private var adding = false; @State private var editing: J?; @State private var quick = ""; @FocusState private var typing: Bool
  var body: some View {
    Sheet(title: "Reminders", most: 900, side: { Button("New reminder", systemImage: "plus") { adding = true }.buttonStyle(.main) }) {
      HStack { Seg(all: [("open", "To do"), ("done", "Done")], on: $show).fixedSize(); Spacer(minLength: 0); Button { app.go(.replies) } label: { HStack(spacing: 7) { Text("Needs reply"); if let n = app.counts.replies.int, n > 0 { Count(n: n) } } }.buttonStyle(.smallPill) }
      if show == "open" { VStack(alignment: .leading, spacing: 8) { HStack { Box("Call the bank tomorrow 9am", text: $quick).focused($typing).onSubmit(add); if !quick.isEmpty { Button("Add", action: add).buttonStyle(.main) } }; if !quick.trimmingCharacters(in: .whitespaces).isEmpty { Text(When.hear(quick).says).font(.system(size: 14)).backed() } } }
      Load(path: "reminders", query: ["show": show]) { d in
        let today = d.today.str, all = d.reminders.list
        if all.isEmpty { Empty(show == "open" ? "Nothing to do." : "Nothing ticked off yet.").panel() }
        ForEach(groups(all, today), id: \.0) { name, rows in Heading(name); VStack(spacing: 0) { Lines(rows, pad: 7) { row($0, today) } }.padding(.horizontal, 12).panel() }
        ForEach(d.problems.list, id: \.self) { x in Label("\(x.title.str): \(x.error.text ?? "could not be passed to Apple Reminders")", systemImage: "exclamationmark.triangle").foregroundStyle(p.bad).font(.system(size: 14)) }
      }
    }.sheet(isPresented: $adding) { ReminderForm() }.sheet(item: Binding { editing.map(Held.init) } set: { editing = $0?.j }) { ReminderForm(r: $0.j) }
  }
  private func add() { let h = When.hear(quick); guard !h.title.isEmpty else { return }; quick = ""; typing = false; app.do("reminders/add", ["title": h.title, "due": h.due], "Reminder added.") }
  private func groups(_ all: [J], _ today: String) -> [(String, [J])] {
    if show == "done" { return all.isEmpty ? [] : [("Done", all)] }; let week = Day.add(today, 7)
    return [("Late", all.filter { $0.day.exists && $0.day.str < today }), ("Today", all.filter { $0.day.str == today }), ("Next 7 days", all.filter { $0.day.str > today && $0.day.str <= week }), ("Later", all.filter { $0.day.str > week }), ("No date", all.filter { !$0.day.exists })].filter { !$0.1.isEmpty }
  }
  private func row(_ r: J, _ today: String) -> some View {
    HStack(alignment: .top, spacing: 8) {
      if let k = r.key.text { Tick(on: r.done.on, label: r.title.str) { app.do("reminders/change", ["key": k, "patch": ["done": !r.done.on]], r.done.on ? "Back on your list." : "Ticked off.") } } else { Image(systemName: "circle.dotted").font(.system(size: 22)).foregroundStyle(p.soft).frame(width: 34, height: 34) }
      Button { if r.key.exists { editing = r } } label: { VStack(alignment: .leading, spacing: 2) {
        Text(r.title.str).font(.system(size: 16, weight: .medium)).multilineTextAlignment(.leading)
        let when = r.done.on ? r.done_at.date.map { "Done \(Day.ago($0).lowercased())" } : r.day.text.map { ($0 == today ? "Today" : $0 == Day.add(today, 1) ? "Tomorrow" : Day.short($0)) + (r.due.str.count > 10 ? ", \(Day.time(r.due.date))" : "") }
        let line = [when, r.person.name.text, r["list"].text, r.repeats.on ? "Repeats" : nil, r.waiting.on ? "Waiting for your Mac" : nil, r.source.text.map { "In \(appName($0))" }].compactMap { $0 }.joined(separator: " \u{b7} ")
        if !line.isEmpty { Text(line).font(.system(size: 14)).foregroundStyle(!r.done.on && r.day.exists && r.day.str < today ? p.bad : p.soft).multilineTextAlignment(.leading) }
      }.frame(maxWidth: .infinity, alignment: .leading).padding(.top, 6) }.buttonStyle(.quiet)
    }
  }
}
struct Held: Identifiable { let j: J; var id: Int { j.hashValue } }

struct ReminderForm: View {
  @Environment(Sauron.self) private var app; var r: J?; var person: (Int, String)?
  @State private var title = ""; @State private var note = ""; @State private var has = false; @State private var timed = false; @State private var when = Date.now
  var body: some View {
    Ask(title: r == nil ? person.map { "Remind me about \($0.1)" } ?? "New reminder" : "Edit reminder", go: r == nil ? "Add" : "Save", ready: !title.trimmingCharacters(in: .whitespaces).isEmpty) {
      let due: String? = has ? (timed ? Day.iso(when) : Day.write(when)) : nil
      if let r { var patch: [String: Any] = [:]; if title != r.title.str { patch["title"] = title }; if note != r.note.str { patch["note"] = note }; if due != r.due.text { patch["due"] = due ?? NSNull() }; return patch.isEmpty ? true : await app.act("reminders/change", ["key": r.key.str, "patch": patch], "Saved.") != nil }
      return await app.act("reminders/add", ["title": title, "note": note, "due": due, "person": person?.0], "Reminder added.") != nil
    } content: {
      Words(person.map { "Call \($0.1)" } ?? "What to do", text: $title)
      Section { HStack { quick("This evening", 0, 18); quick("Tomorrow", 1, 9); quick("In a week", 7, 9) }; Toggle("Date", isOn: $has); if has { DatePicker("On", selection: $when, displayedComponents: .date); Toggle("Time", isOn: $timed); if timed { DatePicker("At", selection: $when, displayedComponents: .hourAndMinute) } } }
      Words("Note", text: $note, axis: .vertical).lineLimit(3...8)
    }.onAppear { if let r, title.isEmpty { title = r.title.str; note = r.note.str; if let d = r.due.date { has = true; when = d; timed = r.due.str.count > 10 } } }
  }
  private func quick(_ t: String, _ days: Int, _ hour: Int) -> some View { Button(t) { let c = Calendar.current; when = c.date(bySettingHour: hour, minute: 0, second: 0, of: c.date(byAdding: .day, value: days, to: .now)!)!; has = true; timed = true }.buttonStyle(.bordered).font(.system(size: 14)).lineLimit(1) }
}

struct RepliesView: View {
  @State private var area = ""
  @Environment(Sauron.self) private var app
  var body: some View { Sheet(title: "Needs reply", under: "Emails from people that you have not answered.", most: 900) { if app.areas.count > 1 { Filters(all: [("", "All")] + app.areas.map { ($0.id.str, $0.name.str) }, on: $area) }; Replies(area: area.isEmpty ? nil : area, whole: true) } }
}
struct Replies: View {
  @Environment(Sauron.self) private var app; @Environment(\.paint) private var p; var person: Int?; var area: String?; var whole = false
  @State private var most = 25
  var body: some View {
    Load(path: "replies", query: ["person": person.map(String.init), "area": area]) { d in
      let all = d.threads.list.sorted { a, b in (a.needs.on ? 1 : 0, a.weight.num ?? 0, a.at.str) > (b.needs.on ? 1 : 0, b.weight.num ?? 0, b.at.str) }
      if all.isEmpty { if whole { Empty("Nobody is waiting on you.").panel() } } else {
        VStack(alignment: .leading, spacing: 0) {
          if !whole { Text("Waiting for your reply").soft().padding(.top, 14) }
          Lines(Array(all.prefix(most)), pad: 11) { t in VStack(alignment: .leading, spacing: 8) {
            Button { if let r = t.ref.int { app.open(.email(r)) } } label: { VStack(alignment: .leading, spacing: 3) { HStack { Text(t.name.str).fontWeight(.semibold).lineLimit(1); if t.unread.on { Circle().fill(p.hot).frame(width: 7, height: 7) }; Spacer(); Text(Day.ago(t.at.date)).soft() }; Text(t.title.str).font(.system(size: 16, weight: .medium)).lineLimit(1); Text(t.ask.text.map(flat) ?? gist(t.snippet.str)).soft().lineLimit(1) } }.buttonStyle(.quiet)
            HStack(spacing: 7) {
              Button("Reply") { if let r = t.ref.int { app.open(.email(r)) } }.buttonStyle(Pill(main: true, small: true)); Button("Done") { mark(t, "done", nil) }.buttonStyle(.smallPill); Spacer(minLength: 0)
              Menu { Button("Tomorrow", systemImage: "moon") { mark(t, "snooze", 1) }; Button("Next week", systemImage: "calendar") { mark(t, "snooze", 7) }; Button("Remind me", systemImage: "bell") { app.do("reminders/add", ["title": "Reply to \(t.name.str): \(t.title.str)", "due": Day.add(Day.today, 1), "person": t.person.int], "Reminder added for tomorrow.") }; if person == nil, let i = t.person.int { Button("Their page", systemImage: "person") { app.open(.person(i)) } }; if let u = t.url.text.flatMap(URL.init) { Link(destination: u) { Label("Open in Gmail", systemImage: "arrow.up.right.square") } }; Divider(); Button("Never show this sender", systemImage: "eye.slash", role: .destructive) { app.do("replies/never", ["ref": t.ref.int], "You will not see them here again.") } } label: { Image(systemName: "ellipsis").frame(width: 34, height: 34) }.menuStyle(.button).buttonStyle(.quiet).menuIndicator(.hidden).fixedSize().accessibilityLabel("More for \(t.title.str)")
            }
          } }
          if all.count > most { Button("Show more") { most += 25 }.buttonStyle(.smallPill).padding(.bottom, 14) }
        }.padding(.horizontal, 16).panel()
      }
    }
  }
  private func mark(_ t: J, _ what: String, _ days: Int?) { let c = Calendar.current; app.do("replies/mark", ["ref": t.ref.int, "what": what, "until": days.map { Day.iso(c.date(bySettingHour: 8, minute: 0, second: 0, of: c.date(byAdding: .day, value: $0, to: .now)!)!) }], what == "done" ? "Done." : "Back then at 8am.") }
}

/// What a goal can count by itself, and what one of them is called.
let goalCounts: [(String, String, String)] = [("run", "Runs", "run"), ("gym", "Gym sessions", "session"), ("bike", "Bike rides", "ride"), ("foil", "Windfoil sessions", "session"), ("sail", "Sailing", "sail"), ("swim", "Swims", "swim"), ("walk", "Walks", "walk"), ("social", "Minutes on social media, at most", "")]

/// A goal that repeats: today or this week, and a dot for each one before.
struct RepeatRow: View {
  @Environment(Sauron.self) private var app; @Environment(\.paint) private var p; let g: J; @State private var editing = false; @State private var ticking = false
  private func n(_ v: Double) -> String { g.counts == J("social") ? hm(v) : v.formatted(.number.precision(.fractionLength(0...2))) }
  private var period: String { g.every.str == "week" ? "this week" : "today" }
  private var line: String {
    let now = g.now.num.map { v in !g.counts.exists && g.target.num == 1 ? (g.met.on ? "Done \(period)" : "Not yet \(period)") : "\(n(v)) of \(n(g.target.num ?? 1))\(g.at_most.on ? " at most" : "") \(period)" } ?? "Your phone has not sent today yet"
    var run = 0; for d in g.past.list.reversed() { if !d.over.on && !d.hit.exists { continue }; if !d.hit.on { break }; run += 1 }
    return run > 1 ? "\(now) \u{b7} \(run) \(g.every.str == "week" ? "weeks" : "days") in a row" : now
  }
  var body: some View {
    let mine = !g.counts.exists, on = mine && g.every.str == "day" ? g.met.on : g.met.on && !g.at_most.on
    HStack(spacing: 10) {
      if mine { Tick(on: on, label: "Today: \(g.title.str)") { if on { app.do("goals/tick", ["id": g.id.int, "on": false], "Taken back.") } else { ticking = true } } } else { Image(systemName: on ? "checkmark.circle.fill" : "circle.dashed").font(.system(size: 22)).foregroundStyle(on ? p.ok : p.soft).frame(width: 34, height: 34).accessibilityLabel(on ? "Reached" : "Counts itself") }
      Button { editing = true } label: { VStack(alignment: .leading, spacing: 3) {
        Text(g.title.str).font(.system(size: 16, weight: .semibold)).multilineTextAlignment(.leading); Text(line).font(.system(size: 14)).foregroundStyle(p.soft).multilineTextAlignment(.leading)
        if g.past.list.count > 1 { HStack(spacing: 4) { ForEach(Array(g.past.list.enumerated()), id: \.offset) { _, d in Image(systemName: d.hit.on ? "circle.fill" : d.hit.exists ? "minus.circle" : "circle").font(.system(size: 11)).foregroundStyle(d.hit.on ? p.steps : d.hit.exists ? p.bad : p.soft) } }.padding(.top, 2).accessibilityElement(children: .ignore).accessibilityLabel("Reached \(g.past.list.filter(\.hit.on).count) of the last \(g.past.list.count)") }
      }.frame(maxWidth: .infinity, alignment: .leading) }.buttonStyle(.quiet)
      if !mine && !g.at_most.on { Button("Log") { app.go(.training) }.buttonStyle(.smallPill) }
    }.sheet(isPresented: $editing) { GoalForm(g: g) }.sheet(isPresented: $ticking) { TickForm(g: g) }
  }
}
struct TickForm: View {
  @Environment(Sauron.self) private var app; let g: J; @State private var note = ""
  var body: some View { Ask(title: g.title.str, go: "Tick it") { await app.act("goals/tick", ["id": g.id.int, "note": note], "Ticked for today.") != nil } content: { Words("What did you do about it today? One line, if you like", text: $note, axis: .vertical) } }
}

struct GoalRow: View {
  let g: J, areas: [J]
  var body: some View { if g.every.exists && !g.done_at.exists { RepeatRow(g: g) } else { OnceRow(g: g, areas: areas) } }
}
struct OnceRow: View {
  @Environment(Sauron.self) private var app; @Environment(\.paint) private var p; let g: J, areas: [J]; @State private var editing = false
  private func n(_ v: Double) -> String { v.formatted(.number.precision(.fractionLength(0...2))) }
  var body: some View {
    let now = g.now.num ?? 0, done = g.done_at.exists, late = !done && g.due.exists && g.due.str < Day.today
    HStack(spacing: 10) {
      Tick(on: done, label: "Reached: \(g.title.str)") { app.do("goals/done", ["id": g.id.int, "done": !done], done ? "Back on your list." : "Reached. Nice.") }
      Button { editing = true } label: { VStack(alignment: .leading, spacing: 3) {
        Text(g.title.str).font(.system(size: 16, weight: .semibold)).strikethrough(done).multilineTextAlignment(.leading)
        let line = [g.target.num.map { "\(n(now)) of \(n($0))" } ?? goalCounts.first { $0.0 == g.counts.str }.map { "\(plural(Int(now), $0.2)) so far" }, done ? nil : g.due.text.map { "\(late ? "was due" : "by") \(Day.dayMonth($0))" }].compactMap { $0 }.joined(separator: " \u{b7} "); if !line.isEmpty { Text(line).font(.system(size: 14)).foregroundStyle(late ? p.bad : p.soft) }
        if let t = g.target.num, !done { Bar(part: now / t) }
      }.frame(maxWidth: .infinity, alignment: .leading) }.buttonStyle(.quiet)
      if g.target.exists && !done && !g.counts.exists { Button("+1") { app.do("goals/step", ["id": g.id.int, "by": 1], "\(g.title.str): \(n(now + 1)) of \(n(g.target.num ?? 0)).") }.buttonStyle(.smallPill).accessibilityLabel("One more: \(g.title.str)") }
    }.sheet(isPresented: $editing) { GoalForm(g: g) }
  }
}
struct GoalForm: View {
  @Environment(Sauron.self) private var app; var g: J?; @State private var title = ""; @State private var area = ""; @State private var why = ""; @State private var target = ""; @State private var has = false; @State private var due = Date.now; @State private var every = ""; @State private var counts = ""
  var body: some View {
    Ask(title: g == nil ? "New goal" : "Edit goal", go: g == nil ? "Add" : "Save", ready: !title.trimmingCharacters(in: .whitespaces).isEmpty, remove: g.map { x in { app.do("goals/remove", ["id": x.id.int], "Goal removed.") } }) {
      var b: [String: Any?] = ["title": title, "area": area, "why": why, "target": target, "due": has ? Day.write(due) : "", "every": every, "counts": counts]; if let id = g?.id.int { b["id"] = id }; return await app.act("goals/save", b, g == nil ? "Goal added." : "Saved.") != nil
    } content: {
      Words("Goal, in your own words", text: $title, axis: .vertical); Words("Number to reach, if you can count it", text: $target)
        #if os(iOS)
        .keyboardType(.decimalPad)
        #endif
      Picker("How often", selection: $every) { Text("Once").tag(""); Text("Every day").tag("day"); Text("Every week").tag("week") }; Picker("Counted by", selection: $counts) { Text("I tick it myself").tag(""); ForEach(goalCounts, id: \.0) { Label($0.1, systemImage: Icon.sport($0.0)).tag($0.0) } }
      if g?.every.exists == true { Button(g?.done_at.exists == true ? "Start again" : "Finished with it") { app.do("goals/done", ["id": g?.id.int, "done": g?.done_at.exists != true], g?.done_at.exists == true ? "Back on your list." : "Moved to Reached.") } }
      Toggle("By a day", isOn: $has); if has { DatePicker("By", selection: $due, displayedComponents: .date) }
      Picker("Part of life", selection: $area) { Text("None").tag(""); ForEach(app.areas, id: \.self) { Text($0.name.str).tag($0.id.str) } }; Words("Why it matters", text: $why, axis: .vertical).lineLimit(2...6)
    }.onAppear { if let g, title.isEmpty { title = g.title.str; area = g.area.str; why = g.why.str; target = g.target.str; every = g.every.str; counts = g.counts.str; if let d = g.due.date { has = true; due = d } } }
  }
}
struct GoalsView: View {
  @State private var adding = false
  var body: some View {
    Sheet(title: "Goals", most: 900, side: { Button("New goal", systemImage: "plus") { adding = true }.buttonStyle(.main) }) { Load(path: "goals") { d in
      let open = d.goals.list.filter { !$0.done_at.exists }, done = d.goals.list.filter { $0.done_at.exists }, ids = d.areas.list.map(\.id)
      if open.isEmpty { Empty("No goals yet. Add the first one in your own words.").panel() }
      ForEach(d.areas.list, id: \.self) { a in part(a.name.str, open.filter { $0.area == a.id }, d) }; part("Everything else", open.filter { !ids.contains($0.area) }, d); if !d.nights.list.isEmpty { Heading("Insta and TikTok after 9pm"); VStack(spacing: 0) { Lines(d.nights.list) { x in HStack { Text(Day.short(x.night.str)); Spacer(); Text("\(plural(x.times.int ?? 0, "time")), \(hm(x.minutes.num ?? 0))").fontWeight(.semibold) }.padding(.vertical, 6) } }.padding(.horizontal, 16).panel() }; part("Reached", done, d)
    } }.sheet(isPresented: $adding) { GoalForm() }
  }
  @ViewBuilder private func part(_ t: String, _ rows: [J], _ d: J) -> some View { if !rows.isEmpty { Heading(t); VStack(spacing: 0) { Lines(rows) { GoalRow(g: $0, areas: d.areas.list) } }.padding(.horizontal, 14).panel() } }
}

struct LinksView: View {
  @Environment(Sauron.self) private var app; @State private var adding = false; @State private var editing: J?
  var body: some View {
    Sheet(title: "Links", under: "These also sit along the top of Home.", most: 900, side: { Button("New link", systemImage: "plus") { adding = true }.buttonStyle(.main) }) { Load(path: "links") { d in
      if d.links.list.isEmpty { Empty("Nothing saved yet.").panel() } else { rows(d.links.list, "Edit") }; if !d.suggested.list.isEmpty { Heading("You open these a lot"); rows(d.suggested.list, "Save") }
    } }.sheet(isPresented: $adding) { LinkForm() }.sheet(item: Binding { editing.map(Held.init) } set: { editing = $0?.j }) { LinkForm(l: $0.j) }
  }
  private func rows(_ all: [J], _ act: String) -> some View { VStack(spacing: 0) { Lines(all) { l in HStack { if let u = URL(string: l.url.str) { Link(destination: u) { VStack(alignment: .leading, spacing: 1) { Text(l.title.str).fontWeight(.semibold).lineLimit(1); Text([u.host()?.replacingOccurrences(of: "www.", with: ""), l.days.int.map { "opened on \(plural($0, "day")) this month" }].compactMap { $0 }.joined(separator: ", ")).soft().lineLimit(1) }.frame(maxWidth: .infinity, alignment: .leading) }.buttonStyle(.quiet) }; Button(act) { editing = l }.buttonStyle(.smallPill) } } }.padding(.horizontal, 16).panel() }
}
struct LinkForm: View {
  @Environment(Sauron.self) private var app; var l: J?; @State private var url = ""; @State private var title = ""; @State private var area = ""
  var body: some View {
    Ask(title: l?.id.exists == true ? "Edit link" : "New link", ready: !url.isEmpty, remove: l?.id.int.map { id in { app.do("links/remove", ["id": id], "Link removed.") } }) { var b: [String: Any?] = ["url": url, "title": title, "area": area]; if let id = l?.id.int { b["id"] = id }; return await app.act("links/save", b, "Saved.") != nil } content: {
      Words("Address", text: $url).autocorrectionDisabled(); Words("Name", text: $title); Picker("Part of life", selection: $area) { Text("None").tag(""); ForEach(app.areas, id: \.self) { Text($0.name.str).tag($0.id.str) } }
    }.onAppear { if let l, url.isEmpty { url = l.url.str; title = l.title.str; area = l.area.str } }
  }
}
