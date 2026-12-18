/* SVG icon sprite for shop client pages (stroke 1.75, round). Usage: <svg class="ic"><use href="#i-car"/></svg> or window.ICON('car','s') */
(function () {
  var P = {
    home: '<path d="M3.5 10.8L12 3.5l8.5 7.3V19a1.5 1.5 0 01-1.5 1.5h-4v-6h-6v6H5A1.5 1.5 0 013.5 19z"/>',
    car: '<path d="M4 16.5v-4l1.7-4.4A2 2 0 017.6 6.8h8.8a2 2 0 011.9 1.3L20 12.5v4a1 1 0 01-1 1h-1M4 16.5a1 1 0 001 1h1M4 12.5h16"/><circle cx="7.6" cy="17.2" r="1.9"/><circle cx="16.4" cy="17.2" r="1.9"/>',
    cal: '<rect x="3.5" y="5" width="17" height="15.5" rx="4"/><path d="M8 3v4M16 3v4M3.5 10h17"/>',
    calcheck: '<rect x="3.5" y="5" width="17" height="15.5" rx="4"/><path d="M8 3v4M16 3v4M3.5 10h17M9 15l2.2 2.2L15.5 13"/>',
    chat: '<path d="M20.5 12a8.2 8.2 0 01-12 7.2L4 20.5l1.2-4.1A8.2 8.2 0 1120.5 12z"/><path d="M9 11.5h6M9 14.5h3.5"/>',
    doc: '<path d="M7 3.5h7l5 5V19.5a1 1 0 01-1 1H7a1 1 0 01-1-1v-15a1 1 0 011-1z"/><path d="M14 3.5v5h5M9 13h6M9 16.5h4"/>',
    wrench: '<path d="M14.7 6.3a1 1 0 000 1.4l1.6 1.6a1 1 0 001.4 0l3.77-3.77a6 6 0 01-7.94 7.94l-6.91 6.91a2.12 2.12 0 01-3-3l6.91-6.91a6 6 0 017.94-7.94l-3.76 3.76z"/>',
    drop: '<path d="M12 3.5s6 6.2 6 10.6a6 6 0 01-12 0c0-4.4 6-10.6 6-10.6z"/><path d="M9.5 14.5a2.6 2.6 0 002.5 2.4"/>',
    tire: '<circle cx="12" cy="12" r="8.8"/><circle cx="12" cy="12" r="3.2"/><path d="M12 3.2v5.6M12 15.2v5.6M3.2 12h5.6M15.2 12h5.6"/>',
    gauge: '<path d="M3.5 17a9 9 0 1117 0"/><path d="M12 17l4.2-6"/><circle cx="12" cy="17" r="1"/>',
    battery: '<rect x="2.8" y="7.5" width="16" height="9.5" rx="2.5"/><path d="M21.5 11v2.5M7 12.2h4"/>',
    brake: '<circle cx="12" cy="12" r="8.8"/><circle cx="12" cy="12" r="2.4"/><path d="M6.5 7.2A7.4 7.4 0 004.6 12M17.5 16.8A7.4 7.4 0 0019.4 12"/>',
    snow: '<path d="M12 3.5v17M4.6 7.8l14.8 8.4M19.4 7.8L4.6 16.2M9.5 4.8L12 6.8l2.5-2M9.5 19.2l2.5-2 2.5 2"/>',
    sun: '<circle cx="12" cy="12" r="3.8"/><path d="M12 3v2M12 19v2M3 12h2M19 12h2M5.6 5.6L7 7M17 17l1.4 1.4M18.4 5.6L17 7M7 17l-1.4 1.4"/>',
    check: '<path d="M5 12.5l4.6 4.6L19 7.6"/>',
    x: '<path d="M6.5 6.5l11 11M17.5 6.5l-11 11"/>',
    clock: '<circle cx="12" cy="12" r="8.8"/><path d="M12 7.2V12l3.2 2"/>',
    pin: '<path d="M12 21s7-6.1 7-11.4A7 7 0 005 9.6C5 14.9 12 21 12 21z"/><circle cx="12" cy="9.6" r="2.4"/>',
    phone: '<path d="M5.2 3.8h3.3l1.8 4.6-2.3 1.4a11 11 0 005.2 5.2l1.4-2.3 4.6 1.8v3.3a1.8 1.8 0 01-1.9 1.8A16.2 16.2 0 013.4 5.7 1.8 1.8 0 015.2 3.8z"/>',
    chevr: '<path d="M9.5 6l6 6-6 6"/>',
    chevl: '<path d="M14.5 6l-6 6 6 6"/>',
    plus: '<path d="M12 5v14M5 12h14"/>',
    alert: '<path d="M10.3 4.2L2.8 17.6A2 2 0 004.5 20.5h15a2 2 0 001.7-2.9L13.7 4.2a2 2 0 00-3.4 0z"/><path d="M12 9.5v4.2M12 17h.01"/>',
    bell: '<path d="M6 9.5a6 6 0 1112 0c0 5.6 2.2 7 2.2 7H3.8S6 15.1 6 9.5zM10 20a2 2 0 004 0"/>',
    send: '<path d="M20.5 3.5L10.2 13.8M20.5 3.5l-6.6 17-3.7-7-7-3.7z"/>',
    logout: '<path d="M9.5 4H6a2 2 0 00-2 2v12a2 2 0 002 2h3.5M15 8l4 4-4 4M19 12H9.5"/>',
    user: '<circle cx="12" cy="8.2" r="4"/><path d="M4.2 20a7.8 7.8 0 0115.6 0"/>',
    shield: '<path d="M12 3.2l7.5 2.8v5.6c0 4.7-3.2 7.9-7.5 9.2-4.3-1.3-7.5-4.5-7.5-9.2V6z"/><path d="M8.8 12l2.2 2.2 4.2-4.4"/>',
    download: '<path d="M12 4v11M7.2 10.8L12 15.6l4.8-4.8M5 20h14"/>',
    repeat: '<path d="M4.5 12a7.5 7.5 0 0113.2-4.9L19.5 9M19.5 4.5V9H15M19.5 12a7.5 7.5 0 01-13.2 4.9L4.5 15M4.5 19.5V15H9"/>',
    trash: '<path d="M4 7h16M10 11v6M14 11v6M6 7l.9 12.2a1.5 1.5 0 001.5 1.3h7.2a1.5 1.5 0 001.5-1.3L18 7M9 7V4.5h6V7"/>',
    receipt: '<path d="M6 3.5h12v17l-3-2-3 2-3-2-3 2z"/><path d="M9 8.5h6M9 12.5h6"/>',
    key: '<circle cx="8" cy="15" r="4"/><path d="M11 12l9-9M16.5 6.5l3 3"/>',
    info: '<circle cx="12" cy="12" r="8.8"/><path d="M12 11v5M12 7.6h.01"/>',
    mail: '<rect x="3.5" y="5.5" width="17" height="13" rx="3"/><path d="M4.5 8l7.5 5.5L19.5 8"/>',
    list: '<path d="M9 6.5h11M9 12h11M9 17.5h11M4.5 6.5h.01M4.5 12h.01M4.5 17.5h.01"/>',
    ext: '<path d="M14 4h6v6M20 4l-9 9M18 14v4.5a1.5 1.5 0 01-1.5 1.5h-11A1.5 1.5 0 014 18.5v-11A1.5 1.5 0 015.5 6H10"/>',
    spark: '<path d="M12 3.5l1.9 5.4 5.4 1.9-5.4 1.9L12 18.1l-1.9-5.4-5.4-1.9 5.4-1.9z"/>',
    moon: '<path d="M20 14.6A8.4 8.4 0 019.4 4a7.2 7.2 0 1010.6 10.6z"/>',
    tool: '<path d="M4 20l6.5-6.5M13.5 10.5l6-6M9 5l2.5 2.5L8 11 5.5 8.5zM14 14l5 5"/>'
  };
  var s = '<svg xmlns="http://www.w3.org/2000/svg" style="display:none" aria-hidden="true">';
  for (var k in P) s += '<symbol id="i-' + k + '" viewBox="0 0 24 24">' + P[k] + '</symbol>';
  s += '</svg>';
  function put() { if (document.getElementById('i-home')) return; document.body.insertAdjacentHTML('afterbegin', s); }
  if (document.body) put(); else document.addEventListener('DOMContentLoaded', put);
  window.ICON = function (n, c) { return '<svg class="ic' + (c ? ' ' + c : '') + '" aria-hidden="true"><use href="#i-' + n + '"/></svg>'; };
})();
