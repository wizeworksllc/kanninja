// Next runs this file before the app hydrates, so it is the one place that
// lands ahead of react-dom.
//
// WizeLens: React reports every commit to a global hook that react-dom reads
// once, when it loads. Installing it here times each render per component; the
// timings are sent only when this page's server traces it (components/wizelens).

import '@wizeworks/lens-react/install';
