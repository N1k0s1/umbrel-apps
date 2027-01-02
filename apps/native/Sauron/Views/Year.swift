import Charts
import MapKit
import SwiftUI

/// A year in one page.
struct YearView: View {
  @Environment(Sauron.self) private var app; @Environment(\.paint) private var p; @Environment(\.wide) private var wide
  @State private var year = Calendar.current.component(.year, from: .now)
  var body: some View {
    Load(path: "year", query: ["y": String(year)]) { d in Sheet(title: String(year), under: "Your year, counted from everything here.", side: { if wide { years(d).fixedSize() } }) {
      if !wide { years(d) }
      let t = d.totals, all: [(String, String, String)] = [("message", "Messages", n(t.messages)), ("person.2", "Meetings and events", n(t.events)), ("photo", "Photos", n(t.photos)), ("figure.walk", "Steps", big(t.steps.num)), ("moon", "Sleep a night", t.sleep.num.map { hm($0 * 60) } ?? ""), ("music.note", "Songs", n(t.songs)), ("envelope", "Emails sent", n(t.sent)), ("chevron.left.forwardslash.chevron.right", "Commits", n(t.commits)), ("keyboard", "Hours coding", n(t.coding)), ("flame", "Days over 10,000 steps", n(t.ten)), ("book.closed", "Days in your journal", n(t.journal))].filter { !$0.2.isEmpty && $0.2 != "0" }
      LazyVGrid(columns: [GridItem(.adaptive(minimum: wide ? 190 : 150), spacing: 12)], spacing: 12) { ForEach(all, id: \.1) { i, k, v in VStack(alignment: .leading, spacing: 4) { Image(systemName: i).foregroundStyle(p.hot); Text(v).font(.system(size: 28, weight: .bold)).tracking(-1).minimumScaleFactor(0.6).lineLimit(1); Text(k).soft() }.padding(16).frame(maxWidth: .infinity, alignment: .leading).glass(18) } }
      if d.months.list.count > 1 { Card("chart.bar", "Messages by month") { Chart(d.months.list, id: \.self) { m in BarMark(x: .value("Month", m.month.str), y: .value("Messages", m.messages.num ?? 0)).foregroundStyle(p.hot).cornerRadius(5) }.chartYAxis(.hidden).chartXAxis { AxisMarks { v in AxisValueLabel { if let s = v.as(String.self) { Text(Day.read(s + "-01")?.formatted(.dateTime.month(.narrow)) ?? "").foregroundStyle(p.soft) } } } }.frame(height: 130) } }
      Row { people("heart", "You talked to most", d.people.list, "message"); people("sparkles", "New this year", d.fresh.list, "time") }
      if d.busiest.exists || d.walked.exists { Card("star", "Two big days") { if d.busiest.exists { day(d.busiest, "messages in a day") }; if d.walked.exists { day(d.walked, "steps in a day") } } }
      if !d.trips.list.isEmpty { Card(icon: Icon.trip, title: "Trips", end: { Button("All") { app.go(.trips) } }) { Lines(d.trips.list, pad: 8) { t in Button { app.open(.trip(t.id.str)) } label: { HStack { Text(t.name.str).fontWeight(.semibold); Spacer(); Text(Day.dayMonth(t.start.str) + (t.nights.int.map { ", \(plural($0, "night"))" } ?? "")).soft() } }.buttonStyle(.quiet) } } }
      Row { list("mappin", "Where you took photos", d.places.list, "photo"); list("music.mic", "Who you played", d.songs.list, "song") }
      Row { list("iphone", "On your phone", d.apps.list, "hour"); list("bag", "Where you bought things", d.shops.list, "order"); if !d.spent.list.isEmpty { Card("creditcard", "Where the money went") { Lines(d.spent.list, pad: 6) { s in HStack { Text(s.name.str); Spacer(); Text(cash(s.total.num ?? 0, s.currency.str, cents: false)).fontWeight(.semibold) } } } } }
      Row { list("arrow.triangle.branch", "What you worked on", d.commits.list, "commit"); if !d.moments.list.isEmpty { Card("star", "Moments") { Lines(d.moments.list, pad: 6) { m in HStack { Text(m.title.str); Spacer(); Text(Day.dayMonth(m.day.str)).soft() } } } } }
    } }.id(year)
  }
  private func years(_ d: J) -> some View { Seg(all: d.years.list.prefix(8).compactMap { y in y.int.map { ($0, String($0)) } }, on: $year) }
  private func n(_ j: J) -> String { j.num.map { Int($0.rounded()).formatted() } ?? "" }
  private func big(_ v: Double?) -> String { guard let v else { return "" }; return v >= 1e6 ? String(format: "%.1fM", v / 1e6) : Int(v).formatted() }
  private func day(_ x: J, _ what: String) -> some View { Button { app.open(.journal(x.day.str)) } label: { HStack { VStack(alignment: .leading, spacing: 0) { Text("\(Int(x.value.num ?? 0).formatted()) \(what)").fontWeight(.semibold); Text(Day.long(x.day.str)).soft() }; Spacer() } }.buttonStyle(.quiet) }
  @ViewBuilder private func people(_ i: String, _ t: String, _ all: [J], _ unit: String) -> some View { if !all.isEmpty { Card(i, t, tall: true) { Lines(all, pad: 6) { PersonLine(id: $0.id.int, name: $0.name.str, about: plural($0.n.int ?? 0, unit)) } } } }
  @ViewBuilder private func list(_ i: String, _ t: String, _ all: [J], _ unit: String) -> some View { if !all.isEmpty { Card(i, t, tall: true) { Lines(all, pad: 6) { x in HStack { Text(x.name.str).lineLimit(1); Spacer(); Text(plural(x.n.int ?? 0, unit)).soft() } } } } }
}

/// Everywhere a photo was taken. The bigger the dot, the more of them.
struct MapView: View {
  @Environment(Sauron.self) private var app; @Environment(\.paint) private var p; @State private var spots: [J] = []; @State private var on: J?; @State private var wrong: String?
  var body: some View {
    Map(selection: Binding<J?> { on } set: { on = $0 }) { ForEach(spots, id: \.self) { s in Annotation("", coordinate: CLLocationCoordinate2D(latitude: s.lat.num ?? 0, longitude: s.lon.num ?? 0)) { let z = 12 + 9 * log10(Double(s.n.int ?? 1) + 1); Circle().fill(p.hot.opacity(0.75)).overlay(Circle().strokeBorder(.white, lineWidth: 1.5)).frame(width: z, height: z) }.tag(s) } }.mapStyle(.standard(elevation: .flat, pointsOfInterest: .excludingAll)).mapControls { MapCompass(); MapScaleView() }
      .overlay(alignment: .bottom) { VStack(alignment: .leading, spacing: 2) { if let on { Text(on.name.text ?? "Somewhere").font(.system(size: 16, weight: .semibold)); Text("\(plural(on.n.int ?? 0, "photo")), \(on.first == on.last ? Day.short(on.first.str) : "\(Day.dayMonth(on.first.str)) \(on.first.str.prefix(4)) to \(Day.dayMonth(on.last.str)) \(on.last.str.prefix(4))")").soft() } else { Text(wrong ?? "\(spots.reduce(0) { $0 + ($1.n.int ?? 0) }.formatted()) photos in \(plural(spots.count, "place")). Tap a dot.").soft() } }.padding(16).frame(maxWidth: 460, alignment: .leading).panel(18).padding(14) }
      .task { do { spots = try await app.client.get("map").spots.list } catch { wrong = error.localizedDescription } }
  }
}
