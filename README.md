# BerKala - Arsip Dokumen & Catatan Keluarga

**BerKala** adalah aplikasi arsip dokumen penting dan catatan keluarga yang menyimpan seluruh file di **Google Drive** dan seluruh catatan/label di **Google Sheets**, menggunakan **Google Apps Script** sebagai backend serta **PWA (Progressive Web App)** yang dapat dipasang di Android dan iOS.

## Struktur Folder

- `backend/` : Kode Google Apps Script (`appsscript.json`, `Config.gs`, `Auth.gs`, `DriveService.gs`, `NotesService.gs`, `BillsService.gs`, `AgendaService.gs`, `MembersService.gs`, `ReminderService.gs`, `Main.gs`)
- `pwa/` : Aplikasi web statis PWA yang dihosting di GitHub Pages

---

## Cara Pakai & Setup Singkat

1. **Login awal di PWA:**
   - Masukkan nama Anda (misalnya `Ayah`, `Ibu`).
   - PIN / Passcode awal bawaan: **`berkala2026`**.
   - Folder `BerKala - Arsip Keluarga` di Google Drive dan Spreadsheet `BerKala - Database Catatan` akan dibuat otomatis saat login pertama kali (atau saat menjalankan `setupInitial()`).
2. **Segera ubah PIN bawaan:**
   - Buka tab **Pengaturan -> Keamanan: Ubah PIN / Passcode Keluarga** dan ganti `berkala2026` dengan PIN rahasia keluarga Anda.
3. **Otorisasi Google Calendar (sekali saja setelah deploy backend):**
   - Untuk memakai sinkronisasi **Agenda Keluarga** ke **Google Calendar**, buka Editor Google Apps Script -> pilih fungsi `authorizeCalendar` -> klik **Run** -> setujui izin akses Google Calendar.
4. **Pasang di HP (Install PWA):**
   - **Android (Chrome):** Buka URL BerKala -> ketuk **Pasang Aplikasi BerKala** (atau menu titik tiga Chrome -> **Instal aplikasi**).
   - **iPhone / iPad (Safari):** Buka URL BerKala di **Safari** -> ketuk **Bagikan (Share)** -> **Tambah ke Layar Utama (Add to Home Screen)** -> **Tambah**.

---

## Catatan Keamanan & Batasan

- **Batasan ukuran upload:** Maksimal **15 MB per berkas** (batasan payload Google Apps Script Web App). Untuk berkas lebih besar, unggah langsung ke folder `BerKala - Arsip Keluarga` di aplikasi Google Drive.
- **Penghapusan berkas aman:** Menghapus folder atau berkas dari BerKala akan memindahkannya ke **Trash Google Drive** (bisa dipulihkan selama 30 hari).
- **Brute-force protection:** Login akan terkunci sementara selama 5 menit jika terjadi 5 kali salah PIN berturut-turut.
