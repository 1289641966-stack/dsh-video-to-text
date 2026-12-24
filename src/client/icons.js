function iconBase(size, children, className, strokeWidth) {
  return h('svg', {
    viewBox: '0 0 24 24', width: size || 18, height: size || 18, fill: 'none',
    stroke: 'currentColor', strokeWidth: strokeWidth || 1.8, strokeLinecap: 'round',
    strokeLinejoin: 'round', 'aria-hidden': true, focusable: false,
    className: className || undefined,
  }, children)
}

function PanelIcon(props) {
  const size = props && typeof props.size === 'number' ? props.size : 20
  return h('svg', {
    viewBox: '0 0 24 24', width: size, height: size, fill: 'none', stroke: 'currentColor',
    strokeWidth: 1.7, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true, focusable: false,
  },
  h('rect', { x: 3.2, y: 4.4, width: 17.6, height: 12.4, rx: 3.4 }),
  h('path', { d: 'M9.7 7.9 14.3 10.6 9.7 13.3Z', fill: 'currentColor', stroke: 'none' }),
  h('path', { d: 'M5.2 20h8.2M16.2 20h2.6' }))
}

function BrandGlyph({ size = 36 }) {
  return h('svg', { viewBox: '0 0 36 36', width: size, height: size, 'aria-hidden': true, focusable: false, style: { display: 'block' } },
    h('rect', { x: 4, y: 5, width: 25, height: 17.6, rx: 5, fill: '#376BD6' }),
    h('path', { d: 'M11.4 9.6 17.3 12.9 11.4 16.2Z', fill: '#FFFFFF' }),
    h('rect', { x: 14.5, y: 16.2, width: 17.5, height: 15.3, rx: 4.2, fill: '#F8FBFF', stroke: '#2756B4', strokeWidth: 1.3 }),
    h('path', { d: 'M18.2 20.5h9.2M18.2 23.9h6.6', fill: 'none', stroke: '#2B64D8', strokeWidth: 1.9, strokeLinecap: 'round' }),
    h('path', { d: 'M18.2 27.4h8.1', fill: 'none', stroke: '#279B8E', strokeWidth: 1.9, strokeLinecap: 'round' }))
}

function UploadIcon({ size = 26 }) {
  return iconBase(size, [
    h('path', { key: 'a', d: 'M12 15V4M7.5 8.5 12 4l4.5 4.5' }),
    h('path', { key: 'b', d: 'M4.5 15.5v2.8A2.2 2.2 0 0 0 6.7 20.5h10.6a2.2 2.2 0 0 0 2.2-2.2v-2.8' }),
  ], undefined, 1.75)
}

function LinkIcon({ size = 18 }) {
  return iconBase(size, [
    h('path', { key: 'a', d: 'M10.2 13.8a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1.4 1.4' }),
    h('path', { key: 'b', d: 'M13.8 10.2a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1.4-1.4' }),
  ], undefined, 1.8)
}

function LockIcon({ size = 15 }) {
  return iconBase(size, [
    h('rect', { key: 'a', x: 5, y: 10.5, width: 14, height: 10, rx: 2.5 }),
    h('path', { key: 'b', d: 'M8.2 10.5V8a3.8 3.8 0 0 1 7.6 0v2.5M12 14.5v2.2' }),
  ], undefined, 1.7)
}

function WaveIcon({ size = 18 }) {
  return iconBase(size, [
    h('path', { key: 'a', d: 'M4 10v4M8 6.5v11M12 9.2v5.6M16 4.6v14.8M20 9.5v5' }),
  ], undefined, 1.8)
}

function ScanIcon({ size = 18 }) {
  return iconBase(size, [
    h('path', { key: 'a', d: 'M4 8.2V5.8A1.8 1.8 0 0 1 5.8 4h2.4M15.8 4h2.4A1.8 1.8 0 0 1 20 5.8v2.4M20 15.8v2.4a1.8 1.8 0 0 1-1.8 1.8h-2.4M8.2 20H5.8A1.8 1.8 0 0 1 4 18.2v-2.4' }),
    h('path', { key: 'b', d: 'M7.5 9h9M7.5 12h6.7M7.5 15h8.2' }),
  ], undefined, 1.7)
}

function DocIcon({ size = 18 }) {
  return iconBase(size, [
    h('path', { key: 'a', d: 'M6.3 3.5h8l3.7 3.7v12.1a1.2 1.2 0 0 1-1.2 1.2H6.3a1.2 1.2 0 0 1-1.2-1.2V4.7a1.2 1.2 0 0 1 1.2-1.2Z' }),
    h('path', { key: 'b', d: 'M14.3 3.5v3.7h3.7M8.2 11h7.1M8.2 14.3h7.1M8.2 17.4h4.7' }),
  ], undefined, 1.65)
}

function DownloadIcon({ size = 14 }) {
  return iconBase(size, [
    h('path', { key: 'a', d: 'M12 4v11M7.5 10.8 12 15.3l4.5-4.5M5 19.5h14' }),
  ], undefined, 1.8)
}

function CopyIcon({ size = 14 }) {
  return iconBase(size, [
    h('rect', { key: 'a', x: 8.2, y: 8.2, width: 11, height: 11, rx: 2 }),
    h('path', { key: 'b', d: 'M15.6 8.2V6.7A1.7 1.7 0 0 0 13.9 5H6.7A1.7 1.7 0 0 0 5 6.7v7.2a1.7 1.7 0 0 0 1.7 1.7h1.5' }),
  ], undefined, 1.7)
}

function CheckIcon({ size = 14 }) {
  return iconBase(size, [h('path', { key: 'a', d: 'm5 12.5 4.2 4.2L19 6.8' })], undefined, 2)
}

function CheckCircleIcon({ size = 15 }) {
  return iconBase(size, [
    h('circle', { key: 'a', cx: 12, cy: 12, r: 8.8 }),
    h('path', { key: 'b', d: 'm8 12.2 2.7 2.7 5.3-5.5' }),
  ], undefined, 1.8)
}

function AlertIcon({ size = 16 }) {
  return iconBase(size, [
    h('path', { key: 'a', d: 'M10.3 4.6 2.9 17a1.6 1.6 0 0 0 1.4 2.4h15.4a1.6 1.6 0 0 0 1.4-2.4L13.7 4.6a1.95 1.95 0 0 0-3.4 0Z' }),
    h('path', { key: 'b', d: 'M12 9v4.3M12 16.7h.01' }),
  ], undefined, 1.7)
}

function InfoIcon({ size = 14 }) {
  return iconBase(size, [
    h('circle', { key: 'a', cx: 12, cy: 12, r: 8.8 }),
    h('path', { key: 'b', d: 'M12 11v5.2M12 7.8h.01' }),
  ], undefined, 1.8)
}

function PlusIcon({ size = 14 }) {
  return iconBase(size, [h('path', { key: 'a', d: 'M12 5v14M5 12h14' })], undefined, 2)
}

function TrashIcon({ size = 14 }) {
  return iconBase(size, [
    h('path', { key: 'a', d: 'M4.5 7.2h15M9.3 7.2V4.8h5.4v2.4M6.7 7.2l.8 12.1h9l.8-12.1M10 11v4.7M14 11v4.7' }),
  ], undefined, 1.65)
}

function XIcon({ size = 15 }) {
  return iconBase(size, [h('path', { key: 'a', d: 'm6.5 6.5 11 11M17.5 6.5l-11 11' })], undefined, 1.9)
}

function RefreshIcon({ size = 15 }) {
  return iconBase(size, [
    h('path', { key: 'a', d: 'M20 11a8.1 8.1 0 0 0-14.7-3.7L4 9M4 4v5h5M4 13a8.1 8.1 0 0 0 14.7 3.7L20 15M20 20v-5h-5' }),
  ], undefined, 1.8)
}

function Spinner({ size = 18 }) {
  return iconBase(size, [
    h('path', { key: 'a', d: 'M20.4 12a8.4 8.4 0 1 1-2.5-6' }),
  ], 'vt-spinner', 2)
}

function ChevronIcon({ size = 13 }) {
  return iconBase(size, [h('path', { key: 'a', d: 'm6.5 9 5.5 5.5L17.5 9' })], undefined, 1.9)
}

function FilmIcon({ size = 18 }) {
  return iconBase(size, [
    h('rect', { key: 'a', x: 3.5, y: 5, width: 17, height: 14, rx: 3 }),
    h('path', { key: 'b', d: 'M8 5v14M16 5v14M3.5 9.5H8M3.5 14.5H8M16 9.5h4.5M16 14.5h4.5' }),
  ], undefined, 1.65)
}

function ClockIcon({ size = 12 }) {
  return iconBase(size, [
    h('circle', { key: 'a', cx: 12, cy: 12, r: 8.8 }),
    h('path', { key: 'b', d: 'M12 7.3v5l3.1 1.8' }),
  ], undefined, 1.8)
}
