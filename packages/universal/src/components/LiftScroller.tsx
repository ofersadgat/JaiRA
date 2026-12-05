import { ScrollView } from "react-native-gesture-handler";

/**
 * The scroller for things that can be lifted (`Lift`) on a phone: Gesture Handler's `ScrollView`, so
 * its scroll takes part in Gesture Handler's arbitration with the lift's long-press pan. On iOS a plain
 * React Native `ScrollView` is a UIScrollView that Gesture Handler declines to share a touch with, and
 * a drag that starts on a liftable tile then did not scroll the rail (the person, 2026-12-05: "drag to
 * scroll the projects on mobile (i.e. ios) isnt working"). Here a finger that moves before the hold
 * scrolls, and one held still lifts the tile. Same props and ref as React Native's (`scrollTo`,
 * `getNativeScrollRef`). Windows and web have no Gesture Handler: `LiftScroller.windows.tsx`, `.web.tsx`.
 */
export const LiftScroller = ScrollView;
