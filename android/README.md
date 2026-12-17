# PadGrid Android (APK)

โปรเจกต์แอป Android แท้สำหรับควบคุมเมนูเกมมือถือด้วยจอยคอนโทรลเลอร์ (รองรับ Android 8.0 / API 26 ขึ้นไป, เป้าหมาย Android 15 / API 35)

## วิธีสร้างไฟล์ APK

### 1. สร้างอัตโนมัติบน GitHub Actions (แนะนำ — ไม่ต้องลง Android Studio)
1. ซิงก์หรืออัปโหลดโฟลเดอร์ `android/` และ `.github/workflows/build-android-apk.yml` ขึ้น GitHub Repository
2. เปิดแท็บ **Actions** → เลือกเวิร์กโฟลว์ **Build Android APK** → กด **Run workflow**
3. รอบิลด์เสร็จแล้วดาวน์โหลด Artifact ชื่อ `padgrid-debug-apk` และแตกไฟล์เพื่อติดตั้ง `app-debug.apk` บนมือถือ Android

### 2. เปิดด้วย Android Studio
1. เปิด Android Studio แล้วเลือก **Open** ไปที่โฟลเดอร์ `android/` (ใช้ JDK 17 และ Gradle 8.11.1)
2. รอ Gradle ซิงก์เสร็จแล้วเลือกเมนู **Build → Build Bundle(s) / APK(s) → Build APK(s)**

## หมายเหตุการใช้งาน
- **Android 13 ขึ้นไป**: หากเปิดสวิตช์บริการการเข้าถึง (Accessibility) ไม่ได้หลังติดตั้ง APK ให้เข้า **ข้อมูลแอป → จุดสามจุดมุมขวาบน → อนุญาตการตั้งค่าที่จำกัด** ก่อน
- **การนำเข้าโปรไฟล์**: ส่งออกไฟล์ `.padgrid.json` จากเว็บ PadGrid แล้วกด **นำเข้า JSON** ในแอป (หากดาวน์โหลดเป็น ZIP จากเว็บ โปรไฟล์ที่เปิดอยู่จะถูกฝังไว้ที่ `app/src/main/assets/default_profile.json` แล้ว)
- **สแกนหน้าจอด้วย AI (ไม่บังคับ)**: แอปไม่เก็บคีย์ Gemini API ในเครื่อง ให้ใส่ลิงก์ `https://` ของเว็บ PadGrid ที่เผยแพร่แล้วในหน้าตั้งค่าของแอป
