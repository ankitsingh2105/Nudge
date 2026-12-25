// Reads this Mac's calendars (the accounts added in System Settings → Internet
// Accounts) through EventKit and prints them as JSON for Pulse.
//
//   pulse-calendar status                 → {"access": "..."}
//   pulse-calendar events <fromMs> <toMs> → {"access", "accounts", "events"}
//   … --ask                               → show the macOS permission prompt first if it was never answered
//
// It only ever reads. Repeating events arrive already expanded, one per occurrence.
import EventKit
import Foundation

func emit(_ obj: [String: Any]) -> Never {
  let data = (try? JSONSerialization.data(withJSONObject: obj)) ?? Data("{}".utf8)
  FileHandle.standardOutput.write(data)
  exit(0)
}

func access() -> String {
  switch EKEventStore.authorizationStatus(for: .event) {
  case .fullAccess: return "granted"
  case .notDetermined: return "notDetermined"
  case .restricted: return "restricted"
  case .writeOnly: return "writeOnly"
  default: return "denied"
  }
}

func ms(_ date: Date) -> Int { Int((date.timeIntervalSince1970 * 1000).rounded()) }

func email(_ p: EKParticipant?) -> String {
  guard let p = p, p.isCurrentUser else { return "" }
  let s = p.url.absoluteString
  return s.lowercased().hasPrefix("mailto:") ? String(s.dropFirst(7)) : ""
}

func kind(_ t: EKSourceType) -> String {
  switch t {
  case .local: return "local"
  case .exchange: return "exchange"
  case .calDAV: return "caldav"
  case .mobileMe: return "icloud"
  case .subscribed: return "subscribed"
  case .birthdays: return "birthdays"
  @unknown default: return "other"
  }
}

let args = Array(CommandLine.arguments.dropFirst())
let command = args.first ?? "status"
if command == "status" { emit(["access": access()]) }

if access() == "notDetermined" && args.contains("--ask") {
  let done = DispatchSemaphore(value: 0)
  EKEventStore().requestFullAccessToEvents { _, _ in done.signal() }
  done.wait()
}
guard access() == "granted" else { emit(["access": access()]) }

let numbers = args.dropFirst().compactMap { Double($0) }
guard numbers.count >= 2 else { emit(["access": "granted", "error": "usage: events <fromMs> <toMs>"]) }
let store = EKEventStore()
let calendars = store.calendars(for: .event).filter { $0.type != .birthday }

// One line per account that holds at least one calendar.
var accounts: [[String: Any]] = []
var seen = Set<String>()
for cal in calendars {
  guard let source = cal.source, !seen.contains(source.sourceIdentifier) else { continue }
  seen.insert(source.sourceIdentifier)
  accounts.append(["title": source.title, "kind": kind(source.sourceType)])
}

var events: [[String: Any]] = []
if !calendars.isEmpty {
  let predicate = store.predicateForEvents(
    withStart: Date(timeIntervalSince1970: numbers[0] / 1000),
    end: Date(timeIntervalSince1970: numbers[1] / 1000),
    calendars: calendars)
  for ev in store.events(matching: predicate) {
    let me = ev.attendees?.first(where: { $0.isCurrentUser })
    let mine = email(me).isEmpty ? email(ev.organizer) : email(me)
    let repeats = ev.hasRecurrenceRules || ev.isDetached
    events.append([
      "uid": ev.calendarItemExternalIdentifier ?? "",
      "title": ev.title ?? "",
      "startMs": ms(ev.startDate),
      "endMs": ms(ev.endDate),
      "allDay": ev.isAllDay,
      "location": ev.location ?? "",
      "notes": ev.notes ?? "",
      "url": ev.url?.absoluteString ?? "",
      "account": ev.calendar.source?.title ?? "",
      "accountKind": ev.calendar.source.map { kind($0.sourceType) } ?? "other",
      "cancelled": ev.status == .canceled,
      "declined": me?.participantStatus == .declined,
      "selfEmail": mine,
      // The slot this occurrence fills in its series (differs from startMs when it was moved).
      "occurrenceMs": repeats ? ms(ev.occurrenceDate ?? ev.startDate) : NSNull(),
    ])
  }
}
emit(["access": "granted", "accounts": accounts, "events": events])
