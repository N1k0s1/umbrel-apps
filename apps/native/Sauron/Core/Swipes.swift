import SwiftUI
#if os(iOS)
import UIKit

/// A drag that only starts sideways, so the page still scrolls, and a row under it is not pressed when it ends.
private struct SwipeDrag: UIGestureRecognizerRepresentable {
  let on: Bool; let moved: (CGFloat) -> Void, ended: (CGFloat) -> Void
  final class Judge: NSObject, UIGestureRecognizerDelegate {
    func gestureRecognizerShouldBegin(_ g: UIGestureRecognizer) -> Bool { guard let g = g as? UIPanGestureRecognizer else { return true }; let v = g.velocity(in: g.view); return abs(v.x) > abs(v.y) * 1.4 && g.location(in: nil).x > 24 }
  }
  func makeCoordinator(converter: CoordinateSpaceConverter) -> Judge { Judge() }
  func makeUIGestureRecognizer(context: Context) -> UIPanGestureRecognizer { let g = UIPanGestureRecognizer(); g.maximumNumberOfTouches = 1; g.delegate = context.coordinator; g.isEnabled = on; return g }
  func updateUIGestureRecognizer(_ g: UIPanGestureRecognizer, context: Context) { if g.isEnabled != on { g.isEnabled = on } }
  func handleUIGestureRecognizerAction(_ g: UIPanGestureRecognizer, context: Context) { let x = g.translation(in: g.view).x; switch g.state { case .began, .changed: moved(x); case .ended: ended(x); case .cancelled, .failed: ended(0); default: break } }
}

private struct Swiping: ViewModifier {
  @Environment(\.paint) private var p; @State private var x: CGFloat = 0
  let on: Bool; let left: () -> Void, right: () -> Void; private let far: CGFloat = 84
  func body(content: Content) -> some View {
    content.offset(x: x).background { if x != 0 { HStack { if x > 0 { Label("Remind me", systemImage: "bell") }; Spacer(); if x < 0 { Label("Archive", systemImage: "archivebox") } }.font(.system(size: 14, weight: .semibold)).foregroundStyle(.white).padding(.horizontal, 16).frame(maxHeight: .infinity).background(x < 0 ? Color(0x0e7f66) : Color(0x2467b0)).opacity(abs(x) > far ? 1 : 0.55).padding(.vertical, -11).padding(.horizontal, -16).accessibilityHidden(true) } }
      .gesture(SwipeDrag(on: on) { x = max(-150, min(150, $0)) } ended: { end in withAnimation(.snappy(duration: 0.22)) { x = 0 }; if end < -far { left() } else if end > far { right() } })
      .sensoryFeedback(.impact, trigger: abs(x) > far) { $1 && !$0 }
  }
}
#endif
extension View {
  /// Left to archive, right to be reminded. A Mac has the same in the menu of each row.
  func swipes(_ on: Bool, left: @escaping () -> Void, right: @escaping () -> Void) -> some View {
    #if os(iOS)
    modifier(Swiping(on: on, left: left, right: right))
    #else
    self
    #endif
  }
}
