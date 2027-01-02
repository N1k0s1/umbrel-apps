import SwiftUI

/// An email being written. It is kept until it has gone, so it can come back.
struct Draft: Identifiable { let id = UUID(); var account: String?; var to = ""; var cc = ""; var bcc = ""; var subject = ""; var body = ""; var answers: Int? }
struct Named: Identifiable { let id: String }

extension Sauron {
  /// Opens the page to write on, or asks to be allowed first when no account can send yet.
  func write(_ d: Draft = Draft()) {
    Task { do {
      let all = try await client.get("inbox/accounts").accounts.list, can = all.filter { $0.can.mail.on }.map(\.name.str)
      if can.isEmpty || (d.account.map { !can.contains($0) } ?? false) { if let n = d.account ?? all.first?.name.text { allowing = Named(id: n) } else { say("Connect Gmail in Settings, in a browser, first.") } } else { senders = all.filter { $0.can.mail.on }; drafting = d }
    } catch { fail(error) } }
  }
  /// It waits ten seconds on the server, and can be taken back in that time.
  func send(_ d: Draft, from: String) async -> Bool {
    do {
      let r = try await client.post("inbox/send", ["account": from, "to": d.to, "cc": d.cc, "bcc": d.bcc, "subject": d.subject, "body": d.body, "answers": d.answers]), id = r.sending.str
      UserDefaults.standard.set(from, forKey: "mailfrom"); var kept = d; kept.account = from; unsent = (id, kept); toast = Toast(text: "Sending.", sending: id)
      Task {
        try? await Task.sleep(for: .milliseconds((r.wait.int ?? 10_000) + 500)); guard unsent?.id == id else { return }; unsent = nil
        for _ in 0..<20 { if let s = try? await client.get("inbox/sending", ["id": id]) { if s.status.str == "sent" { say("Sent."); turn += 1; return }; if let e = s.error.text { toast = Toast(text: e, bad: true); turn += 1; return } }; try? await Task.sleep(for: .seconds(1)) }
      }
      return true
    } catch { fail(error); return false }
  }
  func takeBack(_ id: String) { Task { do { try await client.post("inbox/back", ["id": id]); say("Taken back."); if let d = unsent, d.id == id { unsent = nil; drafting = d.draft } } catch { fail(error) } } }
}

func sender(_ s: String) -> String { let n = s.prefix { $0 != "<" }.replacingOccurrences(of: "\"", with: "").trimmingCharacters(in: .whitespaces); return n.isEmpty ? s.trimmingCharacters(in: CharacterSet(charactersIn: "<> ")) : n }

/// What was said before, the way email programs put it under an answer.
func quoted(_ m: J) -> String { "\n\nOn \(Day.long(Day.write(m.at.date ?? .now))) at \(Day.time(m.at.date)), \(sender(m["from"].str)) wrote:\n" + m.body.str.trimmingCharacters(in: .whitespacesAndNewlines).components(separatedBy: "\n").prefix(200).map { "> \($0)" }.joined(separator: "\n") }

struct InboxView: View {
  @Environment(Sauron.self) private var app; @Environment(\.paint) private var p; @Environment(\.wide) private var wide
  @AppStorage("mailaccount") private var account = ""; @State private var view = "main"; @State private var q = ""; @State private var asked = ""
  @State private var older: [J] = []; @State private var before: String?; @State private var choosing = false; @State private var picked: Set<Int> = []; @State private var accounts: [J] = []
  @State private var setting = false; @State private var counts: J = .none; @AppStorage("readonlyseen") private var seen = ""
  private let places = [("starred", "Starred"), ("drafts", "Drafts ready"), ("unread", "Unread"), ("sent", "Sent"), ("all", "All mail"), ("bin", "Bin")], tabs = [("main", "Primary"), ("updates", "Updates"), ("promotions", "Promotions"), ("social", "Social"), ("forums", "Forums")]
  private func sum(_ rows: J, _ tab: String? = nil) -> Int { rows.list.filter { (account.isEmpty || $0.account.str == account) && (tab == nil || $0.tab.str == tab) }.reduce(0) { $0 + ($1.n.int ?? 0) } }
  private var query: [String: String?] { ["account": account.isEmpty ? nil : account, "view": view, "q": asked.isEmpty ? nil : asked] }
  private var says: String { let v = (tabs + places).first { $0.0 == view }?.1 ?? "Primary"; return account.isEmpty ? v : "\(v), \(account)" }
  var body: some View {
    let _ = (older, before, accounts, counts) // Read here so the page redraws whichever answer comes first. See NotesView.
    let shut = accounts.filter { !$0.can.mail.on && (account.isEmpty || $0.name.str == account) }.map(\.name.str), told = Set(seen.components(separatedBy: "\n")), telling = shut.filter { !told.contains($0) }
    Sheet(title: "Inbox", most: 900, side: { HStack(spacing: 8) {
      More("More for the inbox") {
        Button(choosing ? "Stop choosing" : "Choose", systemImage: "checkmark.circle") { choosing.toggle(); picked = [] }; Button("Draft settings", systemImage: "sparkles") { setting = true }
        ForEach(shut, id: \.self) { n in Button("Allow changes to \(n)", systemImage: "lock.open") { app.allowing = Named(id: n) } }
      }
      Button("New email", systemImage: "square.and.pencil") { app.write(Draft(account: account.isEmpty || !can(account) ? nil : account)) }.buttonStyle(.main)
    } }) {
      HStack(spacing: 8) { Box("Search mail", text: $q).autocorrectionDisabled().task(id: q) { try? await Task.sleep(for: .milliseconds(300)); if !Task.isCancelled { asked = q.trimmingCharacters(in: .whitespaces) } }; filter }
      if !telling.isEmpty { HStack(spacing: 6) {
        Text(telling.count == 1 ? "\(telling[0]) can only be read." : "\(telling.count) accounts can only be read.").font(.system(size: 14)).lineLimit(1); Spacer(minLength: 4)
        if telling.count == 1 { Button("Allow changes") { app.allowing = Named(id: telling[0]) }.buttonStyle(.smallPill) } else { Menu("Allow changes") { ForEach(telling, id: \.self) { n in Button(n) { app.allowing = Named(id: n) } } }.menuStyle(.button).buttonStyle(.smallPill).fixedSize() }
        Button("Hide this", systemImage: "xmark") { seen = told.union(telling).filter { !$0.isEmpty }.sorted().joined(separator: "\n") }.labelStyle(.iconOnly).font(.system(size: 12, weight: .semibold)).foregroundStyle(p.soft).frame(width: 30).buttonStyle(.quiet)
      }.padding(.leading, 14).padding(.trailing, 6).frame(minHeight: 44).panel(16) }
      ForEach(counts.sending.list.filter { $0.error.exists }, id: \.id) { s in Label("\u{201c}\(s.subject.text ?? "No subject")\u{201d} from \(s.account.str): \(s.error.str)", systemImage: "exclamationmark.triangle").font(.system(size: 14)).foregroundStyle(p.bad).padding(14).frame(maxWidth: .infinity, alignment: .leading).panel(16) }
      if counts.exists, accounts.isEmpty { Empty("No email account yet. Connect Gmail in Settings, in a browser.").panel() }
      if choosing { HStack(spacing: 6) { Text("\(picked.count) chosen").fontWeight(.semibold).lineLimit(1); Spacer(minLength: 0); let sort = Group { Button("Archive", systemImage: "archivebox") { all("archive", "archived") }; Button("Mark read", systemImage: "envelope.open") { all("read", "marked read") }; Button("Bin", systemImage: "trash") { all("bin", "moved to the bin") } }.buttonStyle(.smallPill).disabled(picked.isEmpty); if wide { sort } else { sort.labelStyle(.iconOnly) }; Button("Done") { choosing = false; picked = [] }.buttonStyle(Pill(main: true, small: true)) }.padding(8).panel(16) }
      Load(path: "inbox", query: query) { d in
        let rows = d.threads.list + older
        if rows.isEmpty { Empty(asked.isEmpty ? "Nothing here." : "No email with those words.").panel() } else { VStack(spacing: 0) { Lines(rows, pad: 11) { row($0) } }.padding(.horizontal, 16).panel() }
        if let b = older.isEmpty ? d.before.text : before { Button("Older") { Task { do { let j = try await app.client.get("inbox", query.merging(["before": b]) { $1 }); older += j.threads.list; before = j.before.text } catch { app.fail(error) } } }.buttonStyle(.pill).frame(maxWidth: .infinity) }
      }
    }.onChange(of: query.description) { older = []; before = nil; picked = [] }.onChange(of: app.turn) { if !older.isEmpty { Task { await again() } } }.sheet(isPresented: $setting) { DraftsForm() }
      .onAppear { if let d = app.kept["inbox/accounts"] { take(d) } }.task(id: app.turn) { if let d = try? await app.client.get("inbox/accounts") { take(d) } }
  }
  private func take(_ d: J) { app.kept["inbox/accounts"] = d; counts = d; accounts = d.accounts.list; if !account.isEmpty, !accounts.contains(where: { $0.name.str == account }) { account = "" } }
  /// Account, folder and category in one place.
  private var filter: some View {
    FilterMenu(says: says, on: view != "main" || !account.isEmpty) {
      if accounts.count > 1 { Picker("Account", selection: $account) { Text(named("All accounts", accounts.reduce(0) { $0 + ($1.unread.int ?? 0) })).tag(""); ForEach(accounts, id: \.name) { a in Text(named(a.name.str, a.unread.int ?? 0)).tag(a.name.str) } }.pickerStyle(.inline) }
      Picker("Inbox", selection: $view) { ForEach(tabs, id: \.0) { k, t in Text(named(t, sum(counts.tabs, k))).tag(k) } }.pickerStyle(.inline)
      Picker("Folder", selection: $view) { ForEach(places, id: \.0) { k, t in Text(k == "drafts" ? named(t, sum(counts.drafts)) : t).tag(k) } }.pickerStyle(.inline)
    }
  }
  /// Asks again for the older ones after a change, and leaves them where they are until the answer comes, so the page keeps its place.
  private func again() async {
    let asked = query, most = older.count; guard var b = (try? await app.client.get("inbox", asked))?.before.text else { if asked == query { older = []; before = nil }; return }; var got: [J] = [], next: String?
    while got.count < most { guard let j = try? await app.client.get("inbox", asked.merging(["before": b]) { $1 }) else { return }; got += j.threads.list; next = j.before.text; guard let n = next, !j.threads.list.isEmpty else { break }; b = n }
    if asked == query { older = got; before = next }
  }
  private func named(_ n: String, _ unread: Int) -> String { unread > 0 ? "\(n) \(unread.formatted())" : n }
  private func can(_ a: String) -> Bool { accounts.first { $0.name.str == a }?.can.mail.on ?? false }
  private func row(_ t: J) -> some View {
    HStack(alignment: .top, spacing: 8) {
      if choosing, let r = t.ref.int { Tick(on: picked.contains(r), label: "Choose \(t.title.str)") { if !picked.insert(r).inserted { picked.remove(r) } } }
      Button { if choosing, let r = t.ref.int { if !picked.insert(r).inserted { picked.remove(r) } } else { app.open(.mail(t)) } } label: { VStack(alignment: .leading, spacing: 3) {
        HStack(spacing: 6) { if t.unread.on { Circle().fill(p.hot).frame(width: 8, height: 8).accessibilityLabel("Unread") }; Text((t.sent.on ? "To \(sender(t.to.str))" : sender(t["from"].str)) + ((t.n.int ?? 1) > 1 ? " (\(t.n.int!))" : "")).fontWeight(t.unread.on ? .bold : .medium).lineLimit(1); Spacer(); if t.starred.on { Image(systemName: "star.fill").font(.system(size: 12)).foregroundStyle(p.hot).accessibilityLabel("Starred") }; Text(when(t.at.date)).soft() }.font(.system(size: 16))
        Text(t.title.text ?? "No subject").font(.system(size: 16, weight: t.unread.on ? .semibold : .regular)).lineLimit(1)
        Text(t.needs.on && t.ask.exists ? "Wants: \(flat(t.ask.str))" : gist(t.start.str)).soft().lineLimit(1)
        if account.isEmpty || t.draft.on || !t.labels.list.isEmpty { HStack(spacing: 5) { if t.draft.on { Text("Draft ready").font(.system(size: 12, weight: .semibold)).foregroundStyle(p.hotInk).padding(.horizontal, 10).padding(.vertical, 3).background(Capsule().fill(p.hot)) }; if account.isEmpty { Account(t.account.str) }; ForEach(t.labels.list.prefix(3), id: \.self) { Tag(text: $0.str) } }.padding(.top, 2) }
      }.frame(maxWidth: .infinity, alignment: .leading) }.buttonStyle(.quiet)
        .contextMenu { Button("Choose", systemImage: "checkmark.circle") { choosing = true; if let r = t.ref.int { picked.insert(r) } }; Button("Archive", systemImage: "archivebox") { one(t, "archive", "Archived.") }; Button("Remind me", systemImage: "bell") { remind(t) }; Button(t.starred.on ? "Unstar" : "Star", systemImage: "star") { one(t, t.starred.on ? "unstar" : "star", nil) }; Button(t.unread.on ? "Mark read" : "Mark unread", systemImage: "envelope.badge") { one(t, t.unread.on ? "read" : "unread", nil) }; Button("Bin", systemImage: "trash", role: .destructive) { one(t, "bin", "Moved to the bin.") } }
    }.swipes(!choosing) { one(t, "archive", "Archived.") } right: { remind(t) }
  }
  private func remind(_ t: J) { app.do("reminders/add", ["title": "Reply to \(t.sent.on ? sender(t.to.str) : sender(t["from"].str)): \(t.title.str)", "due": Day.add(Day.today, 1)], "Reminder added for tomorrow.") }
  private func when(_ d: Date?) -> String { d.map { Calendar.current.isDateInToday($0) ? Day.time($0) : Day.dayMonth(Day.write($0)) } ?? "" }
  private func one(_ t: J, _ what: String, _ done: String?) { if can(t.account.str) { app.do("inbox/do", ["ref": t.ref.int, "do": what], done) } else { app.allowing = Named(id: t.account.str) } }
  private func all(_ what: String, _ done: String) {
    let refs = Array(picked); Task {
      let shown = app.kept.filter { $0.key.hasPrefix("inbox|") }.flatMap { $0.value.threads.list } + older; if let off = shown.first(where: { picked.contains($0.ref.int ?? 0) && !can($0.account.str) }) { app.allowing = Named(id: off.account.str); return }
      if await app.act("inbox/do", ["refs": refs, "do": what], "\(plural(refs.count, "conversation")) \(done).") != nil { picked = []; choosing = false }
    }
  }
}

/// One conversation, and everything that can be done to it.
struct MailView: View {
  @Environment(Sauron.self) private var app; @Environment(\.paint) private var p; @Environment(\.dismiss) private var close
  let t: J; @State private var starred = false; @State private var unread = false; @State private var labels: [String] = []; @State private var can = false; @State private var me = ""; @State private var labelling = false; @State private var set = false; @State private var all: [J] = []
  private var theirs: J { all.last { !$0.mine.on } ?? all.last ?? .none }
  var body: some View {
    let _ = (starred, unread, labels, can, me, all) // Read here so the page redraws whichever answer comes first. See NotesView.
    ScrollView { Load(path: "thread", query: ["ref": t.ref.str]) { d in
      let mails = d.list, theirs = mails.last { !$0.mine.on } ?? mails.last ?? J.none
      VStack(alignment: .leading, spacing: 14) {
        Text(t.title.text ?? "No subject").font(.system(size: 28, weight: .bold)).fixedSize(horizontal: false, vertical: true)
        Flow { Account(t.account.str); ForEach(labels, id: \.self) { Tag(text: $0) } }
        ForEach(mails, id: \.ref) { m in Letter(m: m, open: m == mails.last || m == theirs) }
        if let r = t.ref.int, mails.last?.mine.on == false { Waiting(ref: r) { words in reply(mails, theirs, all: false, words: words) } }
      }.onChange(of: d, initial: true) { all = mails }
    }.padding(16).frame(maxWidth: 820).frame(maxWidth: .infinity) }
    .replying { reply(all, theirs, all: false) }
    .toolbar { ToolbarItemGroup {
      Button("Archive", systemImage: "archivebox") { act("archive", "Archived.", leave: true) }; Button("Bin", systemImage: "trash") { act("bin", "Moved to the bin.", leave: true) }
      More("More for this email", bare: true) {
        if everyone(theirs).count > 1 { Button("Reply to all", systemImage: "arrowshape.turn.up.left.2") { reply(all, theirs, all: true) } }
        Button("Forward", systemImage: "arrowshape.turn.up.right") { app.write(Draft(account: t.account.str, subject: t.title.str.lowercased().hasPrefix("fw") ? t.title.str : "Fwd: \(t.title.str)", body: quoted(theirs))) }
        Divider()
        Button(starred ? "Unstar" : "Star", systemImage: starred ? "star.slash" : "star") { act(starred ? "unstar" : "star", nil) { starred.toggle() } }
        Button("Label", systemImage: "tag") { if can { labelling = true } else { app.allowing = Named(id: t.account.str) } }
        Button(unread ? "Mark read" : "Mark unread", systemImage: "envelope.badge") { act(unread ? "read" : "unread", nil, leave: !unread) { unread.toggle() } }
        Button("Remind me", systemImage: "bell") { app.do("reminders/add", ["title": "Reply to \(sender(theirs["from"].str)): \(t.title.str)", "due": Day.add(Day.today, 1)], "Reminder added for tomorrow.") }
        if let r = t.ref.int { Button("Copy for AI", systemImage: "link") { app.copyLink("The email \u{201c}\(t.title.str)\u{201d}", "/inbox?open=\(r)") } }
        if let u = all.last?.url.text.flatMap(URL.init) { Divider(); Link(destination: u) { Label("Open in Gmail", systemImage: "arrow.up.right.square") } }
      }
    } }
    .sheet(isPresented: $labelling) { LabelForm(t: t, labels: $labels) }
    .task {
      if !set { starred = t.starred.on; unread = t.unread.on; labels = t.labels.list.map(\.str); set = true }
      let a = (try? await app.client.get("inbox/accounts"))?.accounts.list.first { $0.name == t.account }; can = a?.can.mail.on ?? false; me = a?.email.str ?? ""
      if unread, can, (try? await app.client.post("inbox/do", ["ref": t.ref.int, "do": "read"])) != nil { unread = false; app.turn += 1 }
    }
  }
  private func act(_ what: String, _ done: String?, leave: Bool = false, then: @escaping () -> Void = {}) { guard can else { app.allowing = Named(id: t.account.str); return }; Task { if await app.act("inbox/do", ["ref": t.ref.int, "do": what], done) != nil { then(); if leave { close() } } } }
  /// Everyone on it but the owner. A comma inside quotes is part of a name.
  private func everyone(_ m: J) -> [String] { var out = [""], quoted = false; for c in [m["from"].str, m.to.str].filter({ !$0.isEmpty }).joined(separator: ",") { if c == "\"" { quoted.toggle() }; if c == ",", !quoted { out.append("") } else { out[out.count - 1].append(c) } }; return out.map { $0.trimmingCharacters(in: .whitespaces) }.filter { !$0.isEmpty && (me.isEmpty || !$0.lowercased().contains(me.lowercased())) } }
  private func reply(_ mails: [J], _ m: J, all: Bool, words: String = "") { app.write(Draft(account: t.account.str, to: all ? everyone(m).joined(separator: ", ") : m.mine.on ? m.to.str : m["from"].str, subject: t.title.str.lowercased().hasPrefix("re:") ? t.title.str : "Re: \(t.title.str)", body: words + quoted(m), answers: mails.last?.ref.int)) }
}
extension View {
  /// The bar along the bottom of an email, where a thumb is.
  func replying(_ act: (() -> Void)?) -> some View { safeAreaInset(edge: .bottom, spacing: 0) { if let act { Button(action: act) { Label("Reply", systemImage: "arrowshape.turn.up.left").frame(maxWidth: .infinity) }.buttonStyle(.main).frame(maxWidth: 420).padding(8).panel(99).padding(.horizontal, 16).padding(.bottom, 10) } } }
}
/// One email, with what it quotes folded away.
struct Letter: View {
  @Environment(\.paint) private var p; let m: J; @State var open: Bool; @State private var earlier = false
  var body: some View {
    let all = m.body.str.trimmingCharacters(in: .whitespacesAndNewlines), cut = all.range(of: #"(?m)^\s*(On .{5,200}wrote:|-{2,}\s*(Original|Forwarded) message|From: .+\n(Sent|Date): )"#, options: .regularExpression).flatMap { $0.lowerBound > all.startIndex ? $0.lowerBound : nil }
    VStack(alignment: .leading, spacing: 8) {
      Button { open.toggle() } label: { HStack { Text(m.mine.on ? "You" : sender(m["from"].str)).fontWeight(.semibold).lineLimit(1); Spacer(); Text("\(Day.short(Day.write(m.at.date ?? .now))), \(Day.time(m.at.date))").soft() } }.buttonStyle(.quiet)
      if open {
        Text("To \(m.to.text ?? "you")").soft().lineLimit(2)
        Text(cut.map { String(all[..<$0]).trimmingCharacters(in: .whitespacesAndNewlines) } ?? (all.isEmpty ? "No text." : all)).font(.system(size: 16)).lineSpacing(3).textSelection(.enabled).frame(maxWidth: .infinity, alignment: .leading)
        if let cut { Button(earlier ? "Hide earlier text" : "Earlier text") { earlier.toggle() }.buttonStyle(.smallPill); if earlier { Text(String(all[cut...])).soft().textSelection(.enabled) } }
        ForEach(m.attachments.list, id: \.self) { Label($0.name.text ?? $0.str, systemImage: "paperclip").soft() }
      }
    }.padding(18).frame(maxWidth: .infinity, alignment: .leading).panel()
  }
}
struct LabelForm: View {
  @Environment(Sauron.self) private var app; let t: J; @Binding var labels: [String]; @State private var name = ""; @State private var known: [String] = []
  var body: some View {
    Ask(title: "Label it", go: "Add", ready: !name.trimmingCharacters(in: .whitespaces).isEmpty) { let n = name.trimmingCharacters(in: .whitespaces); guard await app.act("inbox/do", ["ref": t.ref.int, "do": "label", "label": n], "Labelled \(n).") != nil else { return false }; if !labels.contains(n) { labels.append(n) }; return true } content: {
      Words("Label", text: $name)
      if !labels.isEmpty { Section("On it now") { ForEach(labels, id: \.self) { l in HStack { Text(l); Spacer(); Button("Take off") { Task { if await app.act("inbox/do", ["ref": t.ref.int, "do": "unlabel", "label": l]) != nil { labels.removeAll { $0 == l } } } } } } } }
      let some = known.filter { !labels.contains($0) && (name.isEmpty || $0.localizedCaseInsensitiveContains(name)) }.prefix(12); if !some.isEmpty { Section("Your labels") { ForEach(some, id: \.self) { l in Button(l) { name = l } } } }
    }.task { known = (try? await app.client.get("inbox/labels", ["account": t.account.str]))?.labels.list.map(\.name.str) ?? [] }
  }
}

/// A box for addresses that offers people as they are typed. Several are split by commas.
struct AddressBox: View {
  @Environment(Sauron.self) private var app; let label: String; @Binding var text: String; @State private var found: [J] = []; @FocusState private var typing: Bool
  private var word: String { (text.components(separatedBy: ",").last ?? "").trimmingCharacters(in: .whitespaces) }
  var body: some View {
    Words(label, text: $text, axis: .vertical).focused($typing).autocorrectionDisabled()
      #if os(iOS)
      .textInputAutocapitalization(.never).keyboardType(.emailAddress)
      #endif
      .task(id: text) { let w = word; guard typing, w.count > 1, !w.contains(">") else { found = []; return }; try? await Task.sleep(for: .milliseconds(180)); guard !Task.isCancelled else { return }; found = (try? await app.client.get("inbox/who", ["q": w]))?.people.list ?? [] }
    if typing { ForEach(found.prefix(5), id: \.self) { x in Button { let start = text.components(separatedBy: ",").dropLast().map { $0.trimmingCharacters(in: .whitespaces) }, n = x.name.str.filter { !"\",<>".contains($0) }; text = (start + [n.isEmpty ? x.address.str : "\(n) <\(x.address.str)>"]).joined(separator: ", ") + ", "; found = [] } label: { VStack(alignment: .leading) { Text(x.name.text ?? x.address.str); Text(x.address.str).font(.system(size: 14)).foregroundStyle(.secondary) } } } }
  }
}
struct Compose: View {
  @Environment(Sauron.self) private var app; @State var d: Draft; @State private var from = ""; @State private var more = false
  var body: some View {
    Ask(title: d.answers == nil ? "New email" : "Reply", go: "Send", ready: !d.to.trimmingCharacters(in: CharacterSet(charactersIn: ", ")).isEmpty) { var x = d; for k in [\Draft.to, \Draft.cc, \Draft.bcc] { x[keyPath: k] = x[keyPath: k].trimmingCharacters(in: CharacterSet(charactersIn: ", \n")) }; return await app.send(x, from: from) } content: {
      Section {
        if app.senders.count > 1 { Picker("From", selection: $from) { ForEach(app.senders, id: \.name) { a in Text(a.email.text.map { "\(a.name.str) (\($0))" } ?? a.name.str).tag(a.name.str) } }.disabled(d.answers != nil) } else { LabeledContent("From", value: app.senders.first?.email.text ?? from) }
        AddressBox(label: "To", text: $d.to); if more { AddressBox(label: "Cc", text: $d.cc); AddressBox(label: "Bcc", text: $d.bcc) } else { Button("Cc and Bcc") { more = true } }
        Words("Subject", text: $d.subject)
      }
      Section { TextEditor(text: $d.body).frame(minHeight: 240).accessibilityLabel("Message") }
    }.interactiveDismissDisabled().onAppear { let names = app.senders.map(\.name.str), last = UserDefaults.standard.string(forKey: "mailfrom") ?? ""; from = d.account ?? (names.contains(last) ? last : names.first ?? ""); more = !d.cc.isEmpty || !d.bcc.isEmpty }
  }
}

/// How to let Sauron change things on one account. Google only ever answers to the address it was given, so the last step is a paste.
struct Allow: View {
  @Environment(Sauron.self) private var app; let name: String; @State private var w: J = .none; @State private var pasted = ""; @State private var wrong: String?
  var body: some View {
    Ask(title: "Allow changes", go: "Finish", ready: !pasted.isEmpty) {
      do { let r = try await app.client.post("google/finish", ["state": w.state.str, "pasted": pasted]); app.turn += 1; app.say(r.can.mail.on && r.can.calendar.on ? "\(name) is ready." : "\(name) is ready for \(r.can.mail.on ? "mail" : "the calendar") only. One of the boxes was not ticked."); return true } catch { wrong = error.localizedDescription; return false }
    } content: {
      Section { Text("So far Sauron can only read \(name). Sending, sorting and inviting need your say so, once for each account.") }
      Section("1. Say yes to Google") { if let u = w.url.text.flatMap(URL.init) { Link("Open Google\u{2019}s page", destination: u); if let e = w.email.text { Text("Pick \(e), and leave every box ticked.") } } else if wrong == nil { ProgressView() } }
      Section("2. Bring back the address") { Text("You then land on a page that will not load. That is meant to happen. Copy its whole address and paste it here."); Words("http://127.0.0.1:8085/?state=...", text: $pasted).autocorrectionDisabled(); PasteButton(payloadType: String.self) { pasted = $0.first ?? "" } }
      if let wrong { Text(wrong).foregroundStyle(.red) }
      Section { Text("Only you can use it, signed in here or in a browser. Ask, and the jobs that run overnight, cannot send anything.").font(.footnote).foregroundStyle(.secondary) }
    }.task { do { w = try await app.client.post("google/widen", ["name": name]) } catch { wrong = error.localizedDescription } }
  }
}
