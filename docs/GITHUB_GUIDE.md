# DocCare – Beginner Step-by-Step GitHub Upload Guide (Windows PowerShell)

This guide walks you through safely uploading your complete **DocCare** project to GitHub without leaking any passwords or secrets.

---

## Security Check BEFORE You Push

DocCare already includes a `.gitignore` file that automatically excludes:
- `backend/.env` and any `.env*` files (while keeping the safe template `backend/.env.example`)
- `node_modules/` and `backend/node_modules/`
- `backend/uploads/*` (temporary PDF uploads)
- `*.log`, `*.pem`, `*.key`, `service-account*.json`, and `*.zip`

**NEVER commit:**
- MongoDB Atlas connection strings (`MONGODB_URI`)
- `JWT_SECRET` or `CRON_SECRET`
- Cloudinary API Key/Secret
- Gmail / SMTP App Passwords
- SMS Provider API keys

---

## Step 1: Create a GitHub Account (If You Don't Have One)

1. Open [https://github.com](https://github.com) in your browser.
2. Click **Sign up**, enter your email, create a strong password, choose a username, and verify your email address.

---

## Step 2: Create a New Repository Named `DocCare`

1. After logging into GitHub, click the **`+`** icon in the top-right corner and select **New repository**.
2. **Repository name:** `DocCare`
3. **Description:** `Personal Documents, Bills and Warranty Reminder System (Full-Stack Minor Project)`
4. **Visibility – Private vs Public:**
   - **Recommended: Choose `Private`.** A private repository protects your minor project source code while you are developing and configuring deployment, and prevents accidental exposure. You can invite teammates/evaluators or switch to `Public` later if your college requires it.
5. **IMPORTANT:** Do **NOT** check *"Add a README file"*, *"Add .gitignore"*, or *"Choose a license"* — DocCare already has those files locally!
6. Click **Create repository**.
7. Copy your **actual HTTPS repository URL** shown on the screen (it looks like `https://github.com/<your-username>/DocCare.git`).

---

## Step 3: Open Windows PowerShell in the `DocCare` Project Folder

```powershell
cd "C:\Users\Sahana R Kulkarni\OneDrive\Desktop\DocCare (Website)\DocCare"
```

---

## Step 4: Configure Your Git Identity (First Time Only)

Replace the placeholders with your real name and GitHub email:

```powershell
git config --global user.name "Your Full Name"
git config --global user.email "your-github-email@example.com"
```

---

## Step 5: Initialize Git in the Project Folder

```powershell
git init
```

---

## Step 6: Check Git Status (Verify No Secrets Are Listed!)

```powershell
git status
```

**STOP AND CHECK:**
- Make sure `backend/.env` is **NOT** in the list!
- Make sure `backend/node_modules/` is **NOT** in the list!
- Make sure `backend/.env.example` **IS** listed (it only contains empty placeholders).

---

## Step 7: Stage All Safe Project Files

```powershell
git add .
```

Double-check staged files before committing:

```powershell
git status
```

---

## Step 8: Commit Your Changes

```powershell
git commit -m "Initial commit: Complete DocCare full-stack project"
```

---

## Step 9: Rename the Default Branch to `main`

```powershell
git branch -M main
```

---

## Step 10: Connect Your Local Folder to Your GitHub Repository

Replace `<YOUR_ACTUAL_GITHUB_REPO_URL>` with the real URL you copied in Step 2:

```powershell
git remote add origin <YOUR_ACTUAL_GITHUB_REPO_URL>
```

Verify the remote was added:

```powershell
git remote -v
```

---

## Step 11: Push the Project to GitHub

```powershell
git push -u origin main
```

*(A browser window from Git Credential Manager may pop up asking you to sign in to GitHub — click **Sign in with your browser** and authorize Git.)*

---

## Step 12: Verify Files Appear on GitHub

1. Refresh your repository page on GitHub (`https://github.com/<your-username>/DocCare`).
2. Confirm you see `frontend/`, `backend/`, `database/`, `docs/`, `tests/`, `Dockerfile`, `.gitignore`, and `README.md`.
3. Open `backend/` on GitHub and confirm `.env.example` is there and **`.env` is NOT there**.

---

## Step 13: How to Push Future Changes

Whenever you edit code later, run these 4 commands inside `DocCare`:

```powershell
git status
git add .
git commit -m "Describe the change you made"
git push
```

---

## Emergency: What If You Accidentally Committed `.env` or a Secret?

Deleting `.env` in a newer commit does **NOT** make a leaked secret safe, because Git history still preserves old commits!

If a secret is ever pushed to GitHub:
1. **Immediately rotate / regenerate the leaked credential** at its provider:
   - MongoDB Atlas -> Database Access -> Change User Password.
   - Cloudinary -> Settings -> Access Keys -> Regenerate API Secret.
   - Gmail -> Google Account -> Security -> App Passwords -> Delete & recreate.
   - Generate a new `JWT_SECRET` and `CRON_SECRET`.
   - Regenerate Twilio/SMS tokens if leaked.
2. Update your local `backend/.env` and Cloud Run environment variables with the new rotated values.
3. Remove the file from Git tracking (`git rm --cached backend/.env`) and ensure `.env` is in `.gitignore`.
4. Optionally scrub Git history using `git filter-repo` or BFG Repo-Cleaner, then force-push. **Rotation (Step 1) is always mandatory!**
