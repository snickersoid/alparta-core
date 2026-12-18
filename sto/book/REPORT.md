# BOOK - post grid, online booking, service reminders, client service book
Code: sto/book (schema, logic, texts, demo, index, public/*, test/unit.js - 23 checks). Tables sto_book_*.
Wiring: loader.js ORDER (+book), core MODULES (menu item "Grid and service"), crm/index.js api (+updateBooking, settings, listMasters, markReminder, deleteBooking).
Public: /sto/zapis/<slug> (online booking, ?embed=1 widget), /sto/kn/<slug>/ (client book, PWA/Mini App). Cabinet: /sto/book/.
Mailings: only outbox status=test (live sending is forbidden in the demo; in real cabinets live=1 + Telegram channel via STO_CLIENT_BOT_TOKEN, MAX/SMS/e-mail stay queued until connected).
Rollback: remove book from ORDER in loader.js (or disabled.json {"book":true}).
Work-order integration: issued work orders (sto_wo_orders issued) are synced into the book history + recommendations from comment/diagnosis; api.bookFromWorkOrder, recordVisit, askExtraWork.
