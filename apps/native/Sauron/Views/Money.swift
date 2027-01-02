import Charts
import SwiftUI

struct MoneyView: View {
  @Environment(Sauron.self) private var app; @Environment(\.paint) private var p; @Environment(\.wide) private var wide
  @State private var month: String?; @State private var category = ""; @State private var q = ""; @State private var most = 40; @State private var budgeting: J?
  private var now: String { String(Day.today.prefix(7)) }
  private func shift(_ m: String, _ n: Int) -> String { Day.read(m + "-01").flatMap { Calendar.current.date(byAdding: .month, value: n, to: $0) }.map { String(Day.write($0).prefix(7)) } ?? m }
  var body: some View {
    let on = month ?? now
    Sheet(title: "Money", side: {
      HStack { Button("Month before", systemImage: "chevron.left") { month = shift(on, -1); most = 40 }.labelStyle(.iconOnly).buttonStyle(.pill); Text(Day.read(on + "-01")?.formatted(.dateTime.month(wide ? .wide : .abbreviated).year()) ?? on).fontWeight(.semibold).lineLimit(1).frame(minWidth: wide ? 140 : 76); Button("Month after", systemImage: "chevron.right") { month = shift(on, 1); most = 40 }.labelStyle(.iconOnly).buttonStyle(.pill).disabled(on >= now) }.padding(5).glass(99)
    }) { Load(path: "money", query: ["month": month]) { m in
      let c = m.currency.str
      Row { summary(m, c); accounts(m, c).frame(maxWidth: wide ? 380 : .infinity) }
      Row { categories(m, c); Owed().frame(maxWidth: wide ? 380 : .infinity) }
      payments(m, c); Subscriptions(); Receipts()
    } }.sheet(item: Binding { budgeting.map(Held.init) } set: { budgeting = $0?.j }) { BudgetForm(c: $0.j) }
  }
  private func summary(_ m: J, _ c: String) -> some View {
    Card("creditcard", "Spent", tall: true) {
      Text(cash(m.spent.num ?? 0, c)).font(.system(size: 40, weight: .bold)).tracking(-1)
      let d = (m.spent.num ?? 0) - (m.before.num ?? 0); Text("\(abs(d) < 1 ? "The same as" : "\(cash(abs(d), c, cents: false)) \(d < 0 ? "less" : "more") than") this far through last month. \(cash(m.earned.num ?? 0, c, cents: false)) came in.").soft()
      Chart(m.months.list, id: \.self) { x in BarMark(x: .value("Month", x.month.str), y: .value("Spent", x.spent.num ?? 0)).foregroundStyle(x.month == m.month ? p.hot : p.soft.opacity(0.45)).cornerRadius(5) }.chartYAxis(.hidden).chartXAxis { AxisMarks { v in AxisValueLabel { if let s = v.as(String.self) { Text(Day.read(s + "-01")?.formatted(.dateTime.month(.narrow)) ?? "").foregroundStyle(p.soft) } } } }.frame(minHeight: 130)
      if let u = m.upto.text { Text("The bank is in up to \(Day.short(u)).").soft() }
    }
  }
  private func accounts(_ m: J, _ c: String) -> some View {
    Card("building.columns", "Accounts", tall: true) {
      Text(cash(m.total.num ?? 0, c)).font(.system(size: 28, weight: .bold)).tracking(-0.6)
      if m.history.list.count > 2 { let all = m.history.list.compactMap { x in x.total.num.map { (x.day.str, $0) } }, low = all.map(\.1).min() ?? 0; Chart(all, id: \.0) { d, v in AreaMark(x: .value("Day", Day.read(d) ?? .now), yStart: .value("Low", low), yEnd: .value("Total", v)).foregroundStyle(LinearGradient(colors: [p.steps.opacity(0.4), .clear], startPoint: .top, endPoint: .bottom)); LineMark(x: .value("Day", Day.read(d) ?? .now), y: .value("Total", v)).foregroundStyle(p.steps) }.chartXAxis(.hidden).chartYAxis(.hidden).chartYScale(domain: .automatic(includesZero: false)).frame(height: 64) }
      Lines(m.accounts.list, pad: 7) { a in HStack(spacing: 10) { Image(systemName: Icon.account(a.kind.str)).font(.system(size: 14)).foregroundStyle(p.hot).frame(width: 24).accessibilityHidden(true); VStack(alignment: .leading, spacing: 0) { Text(a.name.str).font(.system(size: 14, weight: .medium)).lineLimit(1); Text([a.institution.text, a.updated_at.date.map { Date.now.timeIntervalSince($0) > 4 * 86400 ? "stopped \(Day.ago($0).lowercased())" : nil } ?? nil].compactMap { $0 }.joined(separator: ", ")).soft(12) }; Spacer(); Text(cash(a.balance.num ?? 0, a.currency.str)).font(.system(size: 14, weight: .semibold)).opacity(a.counted.on ? 1 : 0.6) } }
    }
  }
  private func categories(_ m: J, _ c: String) -> some View {
    let top = m.categories.list.map { max($0.spent.num ?? 0, $0.budget.num ?? 0) }.max() ?? 1
    return Card(icon: "chart.bar.xaxis", title: "Where it went", tall: true, end: { Button("Add a budget") { budgeting = J.none } }) {
      if m.categories.list.isEmpty { Empty("Nothing spent this month.") }
      Lines(m.categories.list, pad: 8) { x in let over = x.budget.num.map { (x.spent.num ?? 0) > $0 } ?? false
        Button { withAnimation { category = category == x.name.str ? "" : x.name.str } } label: { VStack(spacing: 6) { HStack { Text(x.name.str).fontWeight(category == x.name.str ? .bold : .medium); Text("\(x.n.int ?? 0)").soft(12); Spacer(); Text(cash(x.spent.num ?? 0, c)).fontWeight(.semibold).foregroundStyle(over ? p.bad : p.ink); if let b = x.budget.num { Text("of \(cash(b, c, cents: false))").foregroundStyle(p.soft) } }.font(.system(size: 14)); Bar(part: (x.spent.num ?? 0) / max(1, x.budget.num ?? top), colour: over ? p.bad : p.spend) } }.buttonStyle(.quiet)
          .contextMenu { Button(x.budget.exists ? "Change the budget" : "Set a budget") { budgeting = x } }
      }
    }
  }
  private func payments(_ m: J, _ c: String) -> some View {
    let all = m.tx.list.filter { (category.isEmpty || $0.category.str == category) && (q.isEmpty || $0.who.str.localizedCaseInsensitiveContains(q)) }
    return Card(icon: "list.bullet", title: category.isEmpty ? "Payments" : category, end: { if !category.isEmpty { Button("All") { category = "" } } }) {
      Box("Find a payment", text: $q); if all.isEmpty { Empty("Nothing here.") }
      Lines(Array(all.prefix(most)), pad: 8) { Payment(x: $0, names: m.names.list.map(\.str)) }; if all.count > most { Button("Show more") { most += 60 }.buttonStyle(.smallPill) }
    }
  }
}
struct Payment: View {
  @Environment(Sauron.self) private var app; @Environment(\.paint) private var p; let x: J, names: [String]; @State private var open = false
  var body: some View {
    let v = x.mine.num ?? x.amount.num ?? 0
    Button { open = true } label: { HStack(spacing: 12) { VStack(alignment: .leading, spacing: 1) { HStack(spacing: 5) { (Text(x.who.str).fontWeight(.medium) + Text(x.what.text.map { ", \($0.lowercased())" } ?? "").foregroundStyle(p.soft)).font(.system(size: 16)).lineLimit(1); if (x.receipts.int ?? 0) > 0 { Image(systemName: "paperclip").font(.system(size: 12)).foregroundStyle(p.soft) } }; Text("\(Day.short(x.day.str)) \u{b7} \(x.category.text ?? "Other")").soft() }; Spacer(); Text(cash(v, x.currency.str)).font(.system(size: 16, weight: .semibold)).foregroundStyle(v > 0 ? p.ok : p.ink) }.opacity(x.left_out.on || x.is_transfer.on ? 0.55 : 1) }.buttonStyle(.quiet)
      .sheet(isPresented: $open) { PaymentForm(x: x, names: names) }
  }
}
struct PaymentForm: View {
  @Environment(Sauron.self) private var app; let x: J, names: [String]; @State private var category = ""; @State private var always = false; @State private var more: J = .none
  var body: some View {
    Ask(title: x.who.str, ready: !category.isEmpty) { category == x.category.str && !always ? true : await app.act("money/file", ["ref": x.ref.int, "category": category, "always": always], "Filed under \(category).") != nil } content: {
      Section { LabeledContent("Amount", value: cash(x.amount.num ?? 0, x.currency.str)); LabeledContent("Day", value: Day.long(x.day.str)) }
      Section { Picker("Category", selection: $category) { ForEach(Array(Set(names + [x.category.str])).sorted(), id: \.self) { Text($0.isEmpty ? "None" : $0).tag($0) } }; Toggle("Always for \(x.who.str)", isOn: $always) }
      if !more.receipts.list.isEmpty { Section("Receipts") { ForEach(more.receipts.list, id: \.self) { r in Button(r.name.str) { if let e = r.email.int { app.open(.email(e)) } } } } }
      if !more.maybe.list.isEmpty { Section("Emails that look like the receipt") { ForEach(more.maybe.list, id: \.self) { r in Button { Task { _ = await app.act("receipts/email", ["ref": x.ref.int, "email": r.email.int], "Receipt added."); await load() } } label: { VStack(alignment: .leading) { Text(r.title.str).lineLimit(1); Text(Day.short(r.day.str)).font(.caption) } } } } }
      if !more.shares.list.isEmpty { Section("Split with") { ForEach(more.shares.list, id: \.self) { s in LabeledContent(s.name.str, value: cash(s.amount.num ?? 0, x.currency.str)) } } }
      Section { Button(x.left_out.on ? "Count it again" : "Leave it out of spending") { app.do("money/leave-out", ["ref": x.ref.int, "on": !x.left_out.on], x.left_out.on ? "Counted again." : "Left out.") } }
    }.onAppear { category = x.category.str }.task { await load() }
  }
  private func load() async { more = (try? await app.client.get("payment", ["ref": x.ref.str])) ?? .none }
}
struct BudgetForm: View { @Environment(Sauron.self) private var app; let c: J; @State private var name = ""; @State private var amount = ""; var body: some View { Ask(title: "Monthly budget", ready: !name.isEmpty && Double(amount) != nil, remove: c.budget.exists ? { app.do("money/budget", ["category": c.name.str, "amount": nil], "Budget removed.") } : nil) { await app.act("money/budget", ["category": name, "amount": Double(amount)], "Budget set.") != nil } content: { Words("Category", text: $name); Words("Amount", text: $amount) }.onAppear { name = c.name.str; amount = c.budget.str } } }
struct Owed: View {
  @Environment(Sauron.self) private var app; @Environment(\.paint) private var p
  var body: some View { Card("arrow.left.arrow.right", "Who owes what", tall: true) { Load(path: "owed") { d in
    if d.people.list.isEmpty { Empty("All square.") }
    Lines(d.people.list, pad: 8) { x in HStack { PersonLine(id: x.person.int ?? x.id.int, name: x.name.str, about: x.totals.list.map { t in "\((t.amount.num ?? 0) < 0 ? "you owe " : "owes you ")\(cash(abs(t.amount.num ?? 0), t.currency.str))" }.joined(separator: ", ")) } }
  } } }
}
struct Subscriptions: View { @Environment(Sauron.self) private var app; var body: some View { Load(path: "subscriptions") { d in if !d.list.isEmpty { Card("repeat", "Looks like a subscription") { Lines(d.list, pad: 7) { s in HStack { VStack(alignment: .leading, spacing: 0) { Text(s.who.str).fontWeight(.medium); Text("Every \(s.every.str), next about \(Day.dayMonth(s.next.str))").soft() }; Spacer(); Text(cash(s.amount.num ?? 0, s.currency.str)).fontWeight(.semibold) } } } } } } }
/// What was bought, from emailed receipts. Hidden when the server is too old to have them.
struct Receipts: View {
  @Environment(Sauron.self) private var app; @State private var got: [J] = []; @State private var most = 8
  var body: some View {
    // A stack is there even when empty. A group with nothing in it never asks.
    VStack(spacing: 0) { if !got.isEmpty { Card("bag", "Bought lately") { Lines(Array(got.prefix(most)), pad: 9) { r in Button { if let e = r.ref.int { app.open(.email(e)) } } label: { HStack(alignment: .top) { VStack(alignment: .leading, spacing: 2) { Text(r.vendor.str).fontWeight(.semibold); ForEach(r.items.list.prefix(4), id: \.self) { i in Text([(i.n.int ?? 1) > 1 ? "\(i.n.int!) x" : nil, i.name.text].compactMap { $0 }.joined(separator: " ")).soft().lineLimit(2).multilineTextAlignment(.leading) }; if r.items.list.isEmpty { Text(r.title.str).soft().lineLimit(1) }; Text(Day.short(r.day.str)).soft(12) }; Spacer(); if let t = r.total.num { Text(cash(t, r.currency.str)).fontWeight(.semibold) } } }.buttonStyle(.quiet) }; if got.count > most { Button("Show more") { most += 20 }.buttonStyle(.smallPill) } } } }.task(id: app.turn) { got = (try? await app.client.get("bought"))?.receipts.list ?? [] }
  }
}
