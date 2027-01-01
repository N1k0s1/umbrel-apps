import SwiftUI

/// Runs, gym and the rest. The watch logs most of it, and what it missed is added here.
struct TrainingView: View {
  @Environment(\.paint) private var p; @State private var all = false; @State private var open: Held?
  private let icons = ["run": "figure.run", "gym": "dumbbell", "bike": "figure.outdoor.cycle", "foil": "wind", "sail": "sailboat", "swim": "figure.pool.swim", "walk": "figure.walk"]
  var body: some View {
    Sheet(title: "Training", under: "Your watch logs most of it. Add what it missed.", most: 900, side: { EmptyView() }) { Load(path: all ? "training?days=3650" : "training") { d in
      Flow(gap: 8) { ForEach(["run", "gym", "bike", "foil", "other"], id: \.self) { k in Button(k == "other" ? "Something else" : d.kinds[k].str, systemImage: icons[k] ?? "plus") { open = Held(j: J(["kind": k])) }.buttonStyle(.smallPill) } }
      Load(path: "goals") { g in let mine = g.goals.list.filter { !$0.done_at.exists && $0.counts.exists && $0.counts.str != "social" }; if !mine.isEmpty { Heading("Goals"); VStack(spacing: 0) { Lines(mine) { GoalRow(g: $0, areas: g.areas.list) } }.padding(.horizontal, 14).panel() } }
      if d.sessions.list.isEmpty { Empty("Nothing in the last two months.").panel() }
      ForEach(weeks(d.sessions.list), id: \.0) { w, rows in Heading(name(w)); VStack(alignment: .leading, spacing: 0) { Text(sum(rows)).soft().padding(.top, 12); Lines(rows) { row($0, d.kinds) } }.padding(.horizontal, 16).panel() }
      if !all { Button("Show everything") { all = true }.buttonStyle(.smallPill) }
    } }.sheet(item: $open) { SessionForm(s: $0.j) }
  }
  private func monday(_ day: String) -> String { guard let d = Day.read(day) else { return day }; return Day.add(day, -((Calendar.current.component(.weekday, from: d) + 5) % 7)) }
  private func weeks(_ all: [J]) -> [(String, [J])] { Dictionary(grouping: all) { monday($0.day.str) }.sorted { $0.key > $1.key }.map { ($0.key, $0.value) } }
  private func name(_ w: String) -> String { let now = monday(Day.today); return w == now ? "This week" : w == Day.add(now, -7) ? "Last week" : "Week of \(Day.dayMonth(w))" }
  private func far(_ v: Double) -> String { "\(v.formatted(.number.precision(.fractionLength(0...(v < 10 ? 2 : 1))))) km" }
  private func sum(_ rows: [J]) -> String { let km = rows.filter { $0.kind.str == "run" }.reduce(0) { $0 + ($1.km.num ?? 0) }; return [plural(rows.count, "session"), hm(rows.reduce(0) { $0 + ($1.minutes.num ?? 0) }), km > 0 ? "\(far(km)) run" : nil].compactMap { $0 }.joined(separator: ", ") }
  private func row(_ s: J, _ kinds: J) -> some View {
    Button { open = Held(j: s) } label: { HStack(spacing: 12) {
      Image(systemName: icons[s.kind.str] ?? "figure.mixed.cardio").frame(width: 34, height: 34).background(Circle().fill(p.lift))
      VStack(alignment: .leading, spacing: 1) {
        Text([kinds[s.kind.str].str, s.km.num.map(far)].compactMap { $0 }.joined(separator: ", ")).fontWeight(.semibold)
        Text([Day.short(s.day.str), Day.time(s.at.date), s.source.str == "watch" ? "from your watch" : s.source.str == "place" ? "you were at the gym" : "logged by you", s.left_home.date.map { "left home \(Day.time($0))" }].compactMap { $0 }.joined(separator: " \u{b7} ")).soft()
        let more = [s.sets.text, s.note.text].compactMap { $0 }.joined(separator: "\n"); if !more.isEmpty { Text(more).font(.system(size: 13)) }
      }.multilineTextAlignment(.leading).frame(maxWidth: .infinity, alignment: .leading)
      VStack(alignment: .trailing, spacing: 1) { if let m = s.minutes.num { Text(hm(m)).fontWeight(.semibold) }; if s.kind.str == "run", let k = s.km.num, let m = s.minutes.num, k > 0 { let t = Int((m * 60 / k).rounded()); Text("\(t / 60):\(String(format: "%02d", t % 60)) a km").soft() } }
    }.padding(.vertical, 4).contentShape(.rect) }.buttonStyle(.quiet)
  }
}

/// Logging one. One from the watch or the gym opens with its own time, so sets and a note are added to it and not counted twice.
struct SessionForm: View {
  @Environment(Sauron.self) private var app; let s: J; @State private var kind = "run"; @State private var at = Date.now; @State private var minutes = ""; @State private var km = ""; @State private var sets = ""; @State private var note = ""; @State private var ready = false
  private let kinds = [("run", "Run"), ("gym", "Gym"), ("bike", "Bike"), ("foil", "Windfoil"), ("sail", "Sail"), ("swim", "Swim"), ("walk", "Walk"), ("other", "Other")]
  var body: some View {
    Ask(title: s.id.exists ? "Edit session" : "Log a session", go: s.id.exists ? "Save" : "Log it", remove: s.id.int.map { id in { app.do("training/remove", ["id": id], "Session removed.") } }) {
      var b: [String: Any?] = ["kind": kind, "at": Day.iso(at), "minutes": minutes, "km": kind == "gym" ? "" : km, "sets": kind == "gym" ? sets : "", "note": note]; if let id = s.id.int { b["id"] = id }; return await app.act("training/save", b, s.id.exists ? "Saved." : "Logged.") != nil
    } content: {
      Picker("What", selection: $kind) { ForEach(kinds, id: \.0) { Text($0.1).tag($0.0) } }; DatePicker("Started", selection: $at, in: ...Date.now.addingTimeInterval(600))
      number("Minutes", $minutes); if kind == "gym" { TextField("What you lifted, such as Bench 60 x 8 x 3", text: $sets, axis: .vertical).lineLimit(2...8) } else { number("Kilometres", $km) }; TextField("Note", text: $note)
    }.onAppear { guard !ready else { return }; ready = true; kind = s.kind.text ?? "run"; at = s.at.date ?? .now; minutes = s.minutes.num.map { String(Int($0.rounded())) } ?? ""; km = s.km.str; sets = s.sets.str; note = s.note.str }
  }
  private func number(_ t: String, _ v: Binding<String>) -> some View {
    TextField(t, text: v)
      #if os(iOS)
      .keyboardType(.decimalPad)
      #endif
  }
}
