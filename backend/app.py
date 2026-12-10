from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel
from typing import List, Dict, Optional
from datetime import datetime
import threading
import time
import os
import platform
import subprocess
import shutil
import json
import re
import difflib
import ctypes
from pathlib import Path
from groq import Groq
from dotenv import load_dotenv

# Keep local credentials outside the tracked deployment environment file.
load_dotenv(".env.local", override=True)
load_dotenv()

app = FastAPI()

frontend_origin = os.getenv("FRONTEND_URL")
cors_origins = [frontend_origin] if frontend_origin else ["*"]

app.add_middleware(
    CORSMiddleware,
    allow_origins=cors_origins,
    allow_credentials=bool(frontend_origin),
    allow_methods=["*"],  # Allows all methods
    allow_headers=["*"],  # Allows all headers
)

# TASKPILOT_GROQ_API_KEY / ASHX_GROQ_API_KEY is preferred for development.
client = Groq(api_key=os.getenv("TASKPILOT_GROQ_API_KEY") or os.getenv("ASHX_GROQ_API_KEY") or os.getenv("GROQ_API_KEY"))

from db import get_db_connection

@app.on_event("startup")
def startup_event():
    threading.Thread(target=reminder_loop, daemon=True).start()
    threading.Thread(target=_fetch_startapps_worker, daemon=True).start()
    try:
        init_conn = get_db_connection()
        if not init_conn:
            raise RuntimeError("Database unavailable during startup.")
        init_cursor = init_conn.cursor()
        init_cursor.execute("""
        CREATE TABLE IF NOT EXISTS tasks (
            id SERIAL PRIMARY KEY,
            task TEXT,
            remind_at TEXT,
            done INTEGER DEFAULT 0
        )
        """)
        init_cursor.close()
        init_conn.close()
        print("✅ Database initialized successfully.")
    except Exception as e:
        print(f"⚠️ Database initialization error: {e}")

import sys
if sys.platform == "win32":
    import winreg

# Local tasks store path when Postgres is not available
LOCAL_TASKS_FILE = Path(__file__).resolve().parent / "tasks_db.json"

def get_local_tasks() -> List[Dict]:
    if not LOCAL_TASKS_FILE.exists():
        default_tasks = [
            {"id": 1, "task": "Try out the new dark mode", "remind_at": "", "done": 0},
            {"id": 2, "task": "Ask the AI a complex question", "remind_at": "", "done": 1}
        ]
        save_local_tasks(default_tasks)
        return default_tasks
    try:
        with open(LOCAL_TASKS_FILE, "r", encoding="utf-8") as f:
            return json.load(f)
    except Exception as e:
        print(f"Error reading local tasks file: {e}")
        return []

def save_local_tasks(tasks: List[Dict]):
    try:
        with open(LOCAL_TASKS_FILE, "w", encoding="utf-8") as f:
            json.dump(tasks, f, indent=2)
    except Exception as e:
        print(f"Error saving local tasks file: {e}")

def add_local_task(task_text: str, remind_at: str = "") -> Dict:
    tasks = get_local_tasks()
    new_id = max([t.get("id", 0) for t in tasks] + [0]) + 1
    new_task = {
        "id": new_id,
        "task": task_text,
        "remind_at": remind_at,
        "done": 0
    }
    tasks.insert(0, new_task)
    save_local_tasks(tasks)
    return new_task

def toggle_local_task(task_id: int) -> Optional[Dict]:
    tasks = get_local_tasks()
    for t in tasks:
        if t.get("id") == task_id:
            t["done"] = 1 if t.get("done", 0) == 0 else 0
            save_local_tasks(tasks)
            return t
    return None

def delete_local_task(task_id: int) -> bool:
    tasks = get_local_tasks()
    initial_len = len(tasks)
    tasks = [t for t in tasks if t.get("id") != task_id]
    if len(tasks) != initial_len:
        save_local_tasks(tasks)
        return True
    return False

# ---------- MODELS ----------
class ChatRequest(BaseModel):
    message: str
    history: Optional[List[Dict[str, str]]] = []

class CommandRequest(BaseModel):
    command: str

class TaskCreateRequest(BaseModel):
    task: str
    remind_at: Optional[str] = ""

# ---------- BACKGROUND REMINDER LOOP ----------
def reminder_loop():
    while True:
        try:
            now = datetime.now().strftime("%H:%M")
            conn = None
            try:
                conn = get_db_connection()
            except Exception:
                conn = None

            if conn:
                try:
                    cursor = conn.cursor()
                    cursor.execute(
                        "SELECT id, task FROM tasks WHERE remind_at=%s AND done=0",
                        (now,)
                    )
                    tasks = cursor.fetchall()
                    for task_id, task in tasks:
                        print(f"🔔 [DB] REMINDER: {task}")
                        cursor.execute("UPDATE tasks SET done=1 WHERE id=%s", (task_id,))
                    cursor.close()
                    conn.close()
                except Exception as db_e:
                    print(f"DB reminder check error: {db_e}")
                    if conn:
                        conn.close()

            # Always check local tasks store as well
            local_tasks = get_local_tasks()
            changed = False
            for t in local_tasks:
                if t.get("done", 0) == 0 and t.get("remind_at") == now:
                    print(f"🔔 [LOCAL] REMINDER: {t.get('task')}")
                    t["done"] = 1
                    changed = True
            if changed:
                save_local_tasks(local_tasks)

        except Exception as e:
            print(f"Reminder loop error: {e}")

        time.sleep(15)


@app.get("/health")
def health_check():
    conn = get_db_connection()
    if not conn:
        return {"status": "degraded", "database": "disconnected"}
    conn.close()
    return {"status": "ok", "database": "connected"}


@app.get("/")
def root():
    return {"status": "ok", "message": "TaskPilot backend is running"}


@app.head("/")
def root_head():
    return


# ---------- TASKS ENDPOINTS ----------
@app.get("/tasks")
def list_tasks():
    conn = None
    try:
        conn = get_db_connection()
    except Exception:
        conn = None

    if conn:
        try:
            cursor = conn.cursor()
            cursor.execute("SELECT id, task, remind_at, done FROM tasks ORDER BY id DESC")
            rows = cursor.fetchall()
            cursor.close()
            conn.close()
            return [{"id": r[0], "text": r[1], "time": r[2] or "", "done": bool(r[3])} for r in rows]
        except Exception as e:
            print(f"DB list_tasks error: {e}")
            if conn:
                conn.close()

    # Fallback to local tasks store
    local_tasks = get_local_tasks()
    return [{"id": t.get("id"), "text": t.get("task"), "time": t.get("remind_at", ""), "done": bool(t.get("done", 0))} for t in local_tasks]


@app.post("/tasks")
def create_task(req: TaskCreateRequest):
    conn = None
    try:
        conn = get_db_connection()
    except Exception:
        conn = None

    if conn:
        try:
            cursor = conn.cursor()
            cursor.execute(
                "INSERT INTO tasks (task, remind_at) VALUES (%s, %s) RETURNING id",
                (req.task, req.remind_at or "")
            )
            new_id = cursor.fetchone()[0]
            cursor.close()
            conn.close()
            return {"id": new_id, "text": req.task, "time": req.remind_at or "", "done": False}
        except Exception as e:
            print(f"DB create_task error: {e}")
            if conn:
                conn.close()

    new_t = add_local_task(req.task, req.remind_at or "")
    return {"id": new_t["id"], "text": new_t["task"], "time": new_t["remind_at"], "done": False}


@app.post("/tasks/{task_id}/toggle")
def toggle_task(task_id: int):
    conn = None
    try:
        conn = get_db_connection()
    except Exception:
        conn = None

    if conn:
        try:
            cursor = conn.cursor()
            cursor.execute("SELECT done FROM tasks WHERE id=%s", (task_id,))
            row = cursor.fetchone()
            if row is not None:
                new_done = 0 if row[0] == 1 else 1
                cursor.execute("UPDATE tasks SET done=%s WHERE id=%s", (new_done, task_id))
                cursor.close()
                conn.close()
                return {"id": task_id, "done": bool(new_done)}
            cursor.close()
            conn.close()
        except Exception as e:
            print(f"DB toggle error: {e}")
            if conn:
                conn.close()

    updated = toggle_local_task(task_id)
    if updated:
        return {"id": task_id, "done": bool(updated.get("done", 0))}
    return {"id": task_id, "done": False}


@app.delete("/tasks/{task_id}")
def delete_task(task_id: int):
    conn = None
    try:
        conn = get_db_connection()
    except Exception:
        conn = None

    if conn:
        try:
            cursor = conn.cursor()
            cursor.execute("DELETE FROM tasks WHERE id=%s", (task_id,))
            cursor.close()
            conn.close()
            return {"status": "success", "id": task_id}
        except Exception as e:
            print(f"DB delete error: {e}")
            if conn:
                conn.close()

    delete_local_task(task_id)
    return {"status": "success", "id": task_id}


# ---------- PARSE REMINDER HELPER ----------
def parse_reminder_text(text: str) -> Optional[Dict[str, str]]:
    """Extract task and time from reminder speech / message."""
    t_lower = text.lower().strip()
    
    # Pattern 1: remind me to <task> at <time>
    m1 = re.search(r"remind\s+me(?:\s+to)?\s+(.+?)\s+at\s+([0-9]{1,2}(?::[0-9]{2})?\s*(?:am|pm)?|[0-9]{1,2}:[0-9]{2})", t_lower)
    if m1:
        return {"task": m1.group(1).strip(), "time": format_time_str(m1.group(2).strip())}
    
    # Pattern 2: remind me at <time> to <task>
    m2 = re.search(r"remind\s+me\s+at\s+([0-9]{1,2}(?::[0-9]{2})?\s*(?:am|pm)?|[0-9]{1,2}:[0-9]{2})(?:\s+to)?\s+(.+)", t_lower)
    if m2:
        return {"task": m2.group(2).strip(), "time": format_time_str(m2.group(1).strip())}

    # Pattern 3: set (an)? alarm / reminder for <task> at <time>
    m3 = re.search(r"set\s+(?:an?\s+)?(?:alarm|reminder)(?:\s+for)?\s+(.+?)\s+at\s+([0-9]{1,2}(?::[0-9]{2})?\s*(?:am|pm)?|[0-9]{1,2}:[0-9]{2})", t_lower)
    if m3:
        return {"task": m3.group(1).strip(), "time": format_time_str(m3.group(2).strip())}

    # Pattern 4: set (an)? alarm / reminder at <time> for <task>
    m4 = re.search(r"set\s+(?:an?\s+)?(?:alarm|reminder)\s+at\s+([0-9]{1,2}(?::[0-9]{2})?\s*(?:am|pm)?|[0-9]{1,2}:[0-9]{2})(?:\s+for|\s+to)?\s+(.+)", t_lower)
    if m4:
        return {"task": m4.group(2).strip(), "time": format_time_str(m4.group(1).strip())}

    return None

def format_time_str(raw_time: str) -> str:
    """Normalize raw time strings like '9pm', '9:30 am', '21:30' into standard 'HH:MM'."""
    raw = raw_time.strip().lower()
    m_12 = re.match(r"^(\d{1,2})(?::(\d{2}))?\s*(am|pm)$", raw)
    if m_12:
        h = int(m_12.group(1))
        m = int(m_12.group(2) or 0)
        ampm = m_12.group(3)
        if ampm == "pm" and h < 12:
            h += 12
        elif ampm == "am" and h == 12:
            h = 0
        return f"{h:02d}:{m:02d}"

    m_24 = re.match(r"^(\d{1,2}):(\d{2})$", raw)
    if m_24:
        h = int(m_24.group(1))
        m = int(m_24.group(2))
        return f"{h:02d}:{m:02d}"

    return raw_time


# ---------- AI & CHAT ENDPOINT ----------
@app.post("/ask")
def ask(req: ChatRequest):
    raw_msg = req.message.strip()
    msg = raw_msg.lower()

    # 1. VOICE / TEXT COMMAND: OPEN / LAUNCH APPLICATION
    open_match = re.search(
        r"^(?:please\s+)?(?:can\s+you\s+)?(?:i\s+want\s+(?:you\s+)?to\s+)?(?:open|launch|start|run)(?:\s+up)?\s+(?:(?:a|an|the)\s+)?(?:new\s+(?:tab|window)\s+(?:in|of|for)\s+|another\s+(?:tab\s+in\s+|window\s+in\s+)?|new\s+|the\s+)?(.+)$",
        raw_msg,
        re.IGNORECASE
    )
    if open_match:
        target_app = open_match.group(1).strip()
        # Clean out punctuation and filler suffixes
        target_app = re.sub(r"[.!?]+$", "", target_app).strip()
        target_app = re.sub(r"\s+(?:new\s+tab|new\s+window|tab|window|browser|app|application|please|for me|now)$", "", target_app, flags=re.IGNORECASE).strip()
        target_app = re.sub(r"^(?:the|a|an|new)\s+", "", target_app, flags=re.IGNORECASE).strip()
        batch = launch_multiple_apps(target_app, command_hint=raw_msg)
        if batch["launched"]:
            return {
                "reply": f"🚀 {batch['message']}",
                "status": "success",
                "app": batch["launched"][0]["app"],
                "apps": batch["launched"],
                "app_error": False,
                "message": batch["message"]
            }
        else:
            return {
                "reply": f"⚠️ {batch['message']}",
                "status": "error",
                "app_error": True,
                "message": batch["message"]
            }

    # 2. VOICE / TEXT COMMAND: SET REMINDER / ALARM
    reminder_info = parse_reminder_text(raw_msg)
    if reminder_info:
        task_text = reminder_info["task"]
        time_part = reminder_info["time"]

        conn = None
        try:
            conn = get_db_connection()
        except Exception:
            conn = None

        new_id = int(time.time() * 1000)
        if conn:
            try:
                cursor = conn.cursor()
                cursor.execute(
                    "INSERT INTO tasks (task, remind_at) VALUES (%s, %s) RETURNING id",
                    (task_text, time_part)
                )
                new_id = cursor.fetchone()[0]
                cursor.close()
                conn.close()
            except Exception as e:
                print(f"DB insert reminder error: {e}")
                if conn:
                    conn.close()
                saved = add_local_task(task_text, time_part)
                new_id = saved["id"]
        else:
            saved = add_local_task(task_text, time_part)
            new_id = saved["id"]

        return {
            "reply": f"⏰ Got it! I’ve scheduled an alarm reminder for **{task_text}** at **{time_part}**.",
            "status": "success",
            "reminder": {
                "id": new_id,
                "text": task_text,
                "time": time_part,
                "done": False
            }
        }

    # 3. NORMAL CHAT WITH GROQ LLM
    try:
        messages = [
            {
                "role": "system",
                "content": (
                    "You are TaskPilot, a helpful, concise, and well-structured AI engineering assistant. "
                    "Always organize your responses cleanly using short paragraphs, clear Markdown headings (###), "
                    "bulleted/numbered lists, proper Markdown tables (with a blank line before and after tables), "
                    "and fenced code blocks with language tags (e.g. ```python). Avoid walls of unformatted text."
                )
            }
        ]
        if req.history:
            messages.extend(req.history)
        messages.append({"role": "user", "content": req.message})

        model_name = os.getenv("GROQ_MODEL", "openai/gpt-oss-120b")
        try:
            completion = client.chat.completions.create(
                model=model_name,
                messages=messages
            )
            return {"reply": completion.choices[0].message.content}
        except Exception as model_err:
            print(f"Primary model {model_name} failed: {model_err}, falling back to openai/gpt-oss-20b")
            completion = client.chat.completions.create(
                model="openai/gpt-oss-20b",
                messages=messages
            )
            return {"reply": completion.choices[0].message.content}
    except Exception as e:
        print(f"Chat error: {e}")
        return {
            "reply": "I am operating in offline fallback mode right now because I could not reach my AI brain (internet or API issue). Your message was received, but I cannot generate a deep AI response until the connection is restored."
        }


# ---------- OS APP DISCOVERY & LAUNCH ENGINE ----------
_apps_cache: List[Dict[str, str]] = []
_startapps_cache: List[Dict[str, str]] = []
_cache_time: float = 0.0
_cache_lock = threading.Lock()
_launch_tracker: Dict[str, float] = {}
_launch_lock = threading.Lock()
_startapps_thread_started = False

def _fetch_startapps_worker():
    """Background worker to query Get-StartApps with up to 30s timeout without blocking requests."""
    global _startapps_cache, _cache_time
    if platform.system() != "Windows":
        return
    try:
        p = subprocess.run(
            ["powershell", "-NoProfile", "-Command", "[Console]::OutputEncoding = [System.Text.Encoding]::UTF8; Get-StartApps | ConvertTo-Json"],
            capture_output=True,
            timeout=30
        )
        if p.returncode == 0 and p.stdout:
            raw = json.loads(p.stdout.decode("utf-8", errors="ignore"))
            data = raw if isinstance(raw, list) else [raw]
            parsed = []
            for item in data:
                name = item.get("Name", "").strip()
                appid = item.get("AppID", "").strip()
                if name and appid:
                    parsed.append({"name": name, "appid": appid, "path": ""})
            with _cache_lock:
                _startapps_cache = parsed
                _cache_time = 0.0  # Force merge on next get_installed_windows_apps() call
            print(f"✅ Background StartApps worker indexed {len(parsed)} modern apps.")
    except Exception as e:
        print(f"StartApps worker notice: {e}")

def get_installed_windows_apps() -> List[Dict[str, str]]:
    global _apps_cache, _cache_time, _startapps_thread_started
    now = time.time()
    with _cache_lock:
        if _apps_cache and (now - _cache_time < 600):
            return list(_apps_cache)

    apps = []
    seen = set()

    if platform.system() == "Windows":
        # 1. Start Menu & Desktop Shortcuts (.lnk files)
        start_menu_dirs = [
            os.path.expandvars(r"%APPDATA%\Microsoft\Windows\Start Menu\Programs"),
            os.path.expandvars(r"%ProgramData%\Microsoft\Windows\Start Menu\Programs"),
        ]
        for sdir in start_menu_dirs:
            if os.path.exists(sdir):
                for root, _, files in os.walk(sdir):
                    for f in files:
                        if f.lower().endswith(".lnk"):
                            name = f[:-4].strip()
                            key = name.lower()
                            if key not in seen and not any(skip in key for skip in ["uninstall", "readme", "documentation", "troubleshoot", "help"]):
                                seen.add(key)
                                full_path = os.path.join(root, f)
                                apps.append({"name": name, "path": full_path, "appid": ""})

        desktop_dirs = [
            os.path.expandvars(r"%USERPROFILE%\Desktop"),
            r"C:\Users\Public\Desktop"
        ]
        for ddir in desktop_dirs:
            if os.path.exists(ddir):
                try:
                    for f in os.listdir(ddir):
                        if f.lower().endswith(".lnk"):
                            name = f[:-4].strip()
                            key = name.lower()
                            if key not in seen and not any(skip in key for skip in ["uninstall", "readme", "documentation", "troubleshoot", "help"]):
                                seen.add(key)
                                apps.append({"name": name, "path": os.path.join(ddir, f), "appid": ""})
                except Exception:
                    pass

        # 2. Windows Registry App Paths (HKLM & HKCU)
        for root_hkey in [winreg.HKEY_LOCAL_MACHINE, winreg.HKEY_CURRENT_USER]:
            try:
                with winreg.OpenKey(root_hkey, r"SOFTWARE\Microsoft\Windows\CurrentVersion\App Paths") as key:
                    count = winreg.QueryInfoKey(key)[0]
                    for i in range(count):
                        sub = winreg.EnumKey(key, i)
                        try:
                            with winreg.OpenKey(key, sub) as app_key:
                                val, _ = winreg.QueryValueEx(app_key, "")
                                if val and os.path.exists(val):
                                    friendly = sub.lower().replace(".exe", "").strip()
                                    if friendly not in seen:
                                        seen.add(friendly)
                                        apps.append({"name": friendly.capitalize(), "path": val, "appid": ""})
                        except Exception:
                            pass
            except Exception:
                pass

        # 3. Windows Built-In & Verified System Applications
        builtins = [
            {"name": "Unity Hub", "path": r"C:\Program Files\Unity Hub\Unity Hub.exe", "appid": "com.unity3d.unityhub"},
            {"name": "Google Chrome", "path": r"C:\Program Files\Google\Chrome\Application\chrome.exe", "appid": "Chrome"},
            {"name": "Firefox", "path": "firefox.exe", "appid": "Mozilla.Firefox_n80bbvh6b1yt2!App"},
            {"name": "Visual Studio Code", "path": os.path.expandvars(r"%LOCALAPPDATA%\Programs\Microsoft VS Code\Code.exe"), "appid": "Microsoft.VisualStudioCode"},
            {"name": "Notepad", "path": "notepad.exe", "appid": "Microsoft.WindowsNotepad_8wekyb3d8bbwe!App"},
            {"name": "Calculator", "path": "calc.exe", "appid": "Microsoft.WindowsCalculator_8wekyb3d8bbwe!App"},
            {"name": "Paint", "path": "mspaint.exe", "appid": "mspaint"},
            {"name": "Command Prompt", "path": "cmd.exe", "appid": "cmd"},
            {"name": "PowerShell", "path": "powershell.exe", "appid": "powershell"},
            {"name": "Windows Terminal", "path": "wt.exe", "appid": "Microsoft.WindowsTerminal_8wekyb3d8bbwe!App"},
            {"name": "Task Manager", "path": "taskmgr.exe", "appid": "taskmgr"},
            {"name": "File Explorer", "path": "explorer.exe", "appid": "explorer"},
            {"name": "Windows Settings", "path": "ms-settings:", "appid": "ms-settings:"},
            {"name": "Control Panel", "path": "control.exe", "appid": "control"},
            {"name": "Snipping Tool", "path": "snippingtool.exe", "appid": "Microsoft.ScreenSketch_8wekyb3d8bbwe!App"},
            {"name": "Microsoft Edge", "path": "msedge.exe", "appid": "msedge"},
            {"name": "Camera", "path": "microsoft.windows.camera:", "appid": "Microsoft.WindowsCamera_8wekyb3d8bbwe!App"},
            {"name": "Photos", "path": "ms-photos:", "appid": "Microsoft.Windows.Photos_8wekyb3d8bbwe!App"},
            {"name": "Clock", "path": "ms-clock:", "appid": "Microsoft.WindowsAlarms_8wekyb3d8bbwe!App"},
            {"name": "Microsoft Store", "path": "ms-windows-store:", "appid": "Microsoft.WindowsStore_8wekyb3d8bbwe!App"},
        ]
        for b in builtins:
            if b["name"].lower() not in seen:
                seen.add(b["name"].lower())
                apps.append(b)

        # 4. Trigger asynchronous Get-StartApps worker once & merge any indexed Store/StartApps
        if not _startapps_thread_started:
            _startapps_thread_started = True
            threading.Thread(target=_fetch_startapps_worker, daemon=True).start()

        with _cache_lock:
            startapps_snapshot = list(_startapps_cache)
        for sa in startapps_snapshot:
            sa_key = sa["name"].lower()
            if sa_key not in seen and not any(skip in sa_key for skip in ["uninstall", "readme", "documentation", "troubleshoot", "help"]):
                seen.add(sa_key)
                apps.append(sa)

    with _cache_lock:
        _apps_cache = apps
        _cache_time = now
        return list(_apps_cache)


def score_app(query: str, app_name: str) -> float:
    q = query.lower().strip()
    n = app_name.lower().strip()
    if not q or not n:
        return 0.0

    # Penalize uninstaller, updater, crash handler, diagnostic shortcuts
    if any(p in n for p in ["uninstall", "report a problem", "bug reporter", "troubleshooter", "diagnostics", "crash", "license"]):
        return 5.0

    # Exact matches
    if q == n:
        return 110.0

    n_compact = re.sub(r"[^a-z0-9]", "", n)
    q_compact = re.sub(r"[^a-z0-9]", "", q)
    if q_compact and q_compact == n_compact:
        return 109.0

    # Common aliases & initials (mirrors Windows Search top suggestions)
    alias_map = [
        ({"unity", "unity hub", "unityhub"}, ["unity hub", "unity"]),
        ({"calc", "calculator"}, ["calculator", "calc"]),
        ({"code", "vscode", "vs code", "visual studio code"}, ["visual studio code", "vscode", "code"]),
        ({"vs", "visual studio", "visual studio 2022"}, ["visual studio"]),
        ({"chrome", "google chrome", "googlechrome", "browser", "google"}, ["google chrome", "chrome"]),
        ({"firefox", "mozilla", "mozilla firefox", "fire fox"}, ["firefox", "mozilla firefox"]),
        ({"edge", "ms edge", "microsoft edge"}, ["microsoft edge", "edge"]),
        ({"brave", "brave browser"}, ["brave"]),
        ({"note", "notepad", "note pad", "editor", "text editor"}, ["notepad"]),
        ({"paint", "mspaint", "paint 3d"}, ["paint"]),
        ({"word", "winword", "ms word", "microsoft word", "doc", "docs"}, ["word"]),
        ({"excel", "ms excel", "microsoft excel", "spreadsheet", "sheets"}, ["excel"]),
        ({"ppt", "powerpoint", "power point", "ms powerpoint", "microsoft powerpoint", "presentation", "slides"}, ["powerpoint"]),
        ({"outlook", "ms outlook", "microsoft outlook", "mail", "email"}, ["outlook"]),
        ({"teams", "ms teams", "microsoft teams"}, ["teams"]),
        ({"onenote", "one note"}, ["onenote"]),
        ({"terminal", "windows terminal", "wt", "console"}, ["windows terminal", "terminal"]),
        ({"cmd", "command prompt"}, ["command prompt", "cmd"]),
        ({"powershell", "ps"}, ["powershell"]),
        ({"git bash", "bash", "git"}, ["git bash"]),
        ({"github", "github desktop"}, ["github desktop"]),
        ({"arduino", "arduino ide"}, ["arduino ide", "arduino"]),
        ({"comsol", "comsol multiphysics"}, ["comsol multiphysics", "comsol"]),
        ({"proteus", "proteus 8"}, ["proteus 8 professional", "proteus"]),
        ({"pgadmin", "postgres", "postgresql"}, ["pgadmin 4", "pgadmin"]),
        ({"python", "idle"}, ["python 3.14", "python", "idle"]),
        ({"node", "nodejs", "node.js"}, ["node.js"]),
        ({"wsl", "ubuntu", "linux"}, ["wsl"]),
        ({"taskmgr", "task manager"}, ["task manager"]),
        ({"explorer", "file explorer", "files", "my computer", "this pc"}, ["file explorer", "explorer"]),
        ({"settings", "windows settings"}, ["windows settings", "settings"]),
        ({"control", "control panel"}, ["control panel"]),
        ({"regedit", "registry", "registry editor"}, ["registry editor"]),
        ({"rdp", "remote desktop"}, ["remote desktop connection"]),
        ({"7zip", "7-zip"}, ["7-zip file manager"]),
        ({"camera", "webcam"}, ["camera"]),
        ({"photos", "photo viewer", "gallery", "pictures"}, ["photos"]),
        ({"clock", "alarms", "alarm", "timer", "stopwatch"}, ["clock"]),
        ({"store", "microsoft store", "app store"}, ["microsoft store"]),
        ({"snipping tool", "snip", "snip and sketch", "screenshot"}, ["snipping tool"]),
        ({"sticky notes", "notes"}, ["sticky notes"]),
        ({"spotify", "music"}, ["spotify"]),
        ({"discord"}, ["discord"]),
        ({"steam"}, ["steam"]),
        ({"vlc", "vlc player", "vlc media player", "media player", "video player"}, ["vlc media player", "vlc"]),
        ({"whatsapp"}, ["whatsapp"]),
        ({"telegram"}, ["telegram"]),
        ({"slack"}, ["slack"]),
        ({"zoom", "zoom workplace"}, ["zoom workplace", "zoom"]),
        ({"blender"}, ["blender"]),
        ({"obs", "obs studio"}, ["obs studio", "obs"]),
    ]
    for trigger_keys, targets in alias_map:
        if q in trigger_keys:
            for tgt in targets:
                if n == tgt:
                    return 108.0
                if n.startswith(tgt):
                    return 106.0
                if tgt in n:
                    return 102.0

    # Starts with
    if n.startswith(q):
        return 90.0

    # Word starts with
    words = [w for w in re.split(r"[\s\-_\.]+", n) if w]
    if any(w.startswith(q) for w in words):
        return 85.0

    # Substring in app name
    if q in n:
        return 75.0

    # Partial word matching
    if any(w in n for w in q.split() if len(w) > 2):
        return 50.0

    return difflib.SequenceMatcher(None, q, n).ratio() * 45.0


def search_installed_apps(query: str, limit: int = 5) -> List[Dict[str, str]]:
    raw_q = query.lower().strip()
    clean_q = re.sub(r"^(?:please\s+)?(?:can\s+you\s+)?(?:i\s+want\s+(?:you\s+)?to\s+)?(?:open|launch|start|run|search and open|search for|search)(?:\s+up)?\s+", "", raw_q).strip()
    clean_q = re.sub(r"^(?:(?:a|an|the)\s+)?(?:new\s+(?:tab|window)\s+(?:in|of|for)\s+|another\s+(?:tab\s+in\s+|window\s+in\s+)?|new\s+|the\s+)", "", clean_q).strip()
    clean_q = re.sub(r"\s+(?:new\s+tab|new\s+window|tab|window|browser|app|application|please|for me|now)$", "", clean_q).strip()
    clean_q = re.sub(r"^(?:the|a|an|new)\s+", "", clean_q).strip()
    if not clean_q:
        clean_q = raw_q

    apps = get_installed_windows_apps()
    scored = []
    for app in apps:
        sc = score_app(clean_q, app["name"])
        if sc >= 45.0:
            scored.append((sc, app))
    scored.sort(key=lambda x: x[0], reverse=True)

    results = [item[1] for item in scored[:limit]]

    # DEEP SEARCH FALLBACK:
    # If no strong match found in cache, actively search Program Files & LocalAppData
    if not results or (scored and scored[0][0] < 60.0):
        deep_matches = deep_search_windows_directories(clean_q)
        if deep_matches:
            # Prepend or merge deep matches
            for dm in deep_matches:
                if not any(r["name"].lower() == dm["name"].lower() for r in results):
                    results.insert(0, dm)

    return results[:limit]


def deep_search_windows_directories(clean_q: str) -> List[Dict[str, str]]:
    """Fast, bounded disk scanner for applications when an app isn't found in normal shortcuts."""
    if platform.system() != "Windows" or len(clean_q) < 2:
        return []

    found = []
    start_time = time.time()
    search_dirs = [
        r"C:\Program Files",
        r"C:\Program Files (x86)",
        os.path.expandvars(r"%LOCALAPPDATA%\Programs")
    ]

    skip_dirs = {"windows", "winsxs", "system32", "node_modules", "package cache", "reference assemblies", "dotnet", "common files", "microsoft"}

    for sdir in search_dirs:
        if not os.path.exists(sdir):
            continue
        try:
            for root, dirs, files in os.walk(sdir):
                # Hard time limit of 1.5s to prevent any UI delay
                if time.time() - start_time > 1.5:
                    return found

                rel = root[len(sdir):].strip(os.sep)
                depth = rel.count(os.sep) if rel else 0
                if depth >= 2:
                    dirs[:] = []  # Do not recurse deeper than 2 levels

                # Filter out unnecessary directories
                dirs[:] = [d for d in dirs if d.lower() not in skip_dirs]

                for f in files:
                    if f.lower().endswith(".exe"):
                        f_low = f.lower()
                        if clean_q in f_low and not any(p in f_low for p in ["uninstall", "helper", "crash", "report", "update", "patch", "redist", "setup"]):
                            name = f[:-4]
                            full_path = os.path.join(root, f)
                            found.append({
                                "name": name,
                                "path": full_path,
                                "appid": ""
                            })
                            if len(found) >= 3:
                                return found
        except Exception as e:
            print(f"Deep search error in {sdir}: {e}")

    return found


DETACHED_FLAGS = 0x00000008 | 0x00000200  # DETACHED_PROCESS | CREATE_NEW_PROCESS_GROUP


def _visible_startupinfo():
    """Ensure child GUI windows are never hidden when spawned from a background daemon."""
    si = subprocess.STARTUPINFO()
    si.dwFlags |= subprocess.STARTF_USESHOWWINDOW
    si.wShowWindow = 1  # SW_SHOWNORMAL
    return si


def _launch_windows(target: str) -> bool:
    """Launch an application or shell target reliably so it surfaces to the interactive desktop."""
    if not target:
        return False

    # 1. Handle shell:AppsFolder namespace directly via ShellExecuteW / explorer.exe
    if target.lower().startswith("shell:appsfolder"):
        try:
            ret = ctypes.windll.shell32.ShellExecuteW(None, "open", "explorer.exe", target, None, 1)
            if ret > 32:
                return True
        except Exception:
            pass
        try:
            subprocess.Popen(["explorer.exe", target], creationflags=DETACHED_FLAGS, startupinfo=_visible_startupinfo(), close_fds=True)
            return True
        except Exception as e:
            print(f"Error launching via explorer {target}: {e}")
            return False

    # 2. Native Windows ShellExecute (os.startfile)
    # The gold standard for Windows desktop GUI apps, shortcuts (.lnk), executables (.exe), protocols (calculator:, ms-settings:)
    try:
        os.startfile(target)
        return True
    except Exception:
        pass

    # 3. If target has no extension and is not an absolute path, try appending .exe
    if not os.path.isabs(target) and not target.endswith(".exe") and not target.endswith(".lnk") and ":" not in target:
        try:
            os.startfile(f"{target}.exe")
            return True
        except Exception:
            pass

    # 4. Check if target can be found on Windows PATH
    found_bin = shutil.which(target) or shutil.which(f"{target}.exe")
    if found_bin:
        try:
            os.startfile(found_bin)
            return True
        except Exception:
            pass

    # 5. Detached explorer.exe fallback for verified existing paths
    if os.path.exists(target):
        try:
            subprocess.Popen(
                ["explorer.exe", target],
                creationflags=DETACHED_FLAGS,
                startupinfo=_visible_startupinfo(),
                close_fds=True
            )
            return True
        except Exception as e:
            print(f"Error launching via explorer {target}: {e}")

    return False


def _launch_exe_detached(exe_path: str, args: Optional[List[str]] = None) -> bool:
    """Launch a Windows executable visibly in the interactive desktop session."""
    params = subprocess.list2cmdline(args) if args else None
    work_dir = os.path.dirname(exe_path) if os.path.isabs(exe_path) else None

    # 1. Native Windows ShellExecuteW (instant, no console flash, SW_SHOWNORMAL)
    try:
        ret = ctypes.windll.shell32.ShellExecuteW(None, "open", exe_path, params, work_dir, 1)
        if ret > 32:
            return True
    except Exception as e:
        print(f"ShellExecuteW failed for {exe_path}: {e}")

    # 2. Direct Popen with explicit SW_SHOWNORMAL
    try:
        cmd = [exe_path] + (args or [])
        subprocess.Popen(cmd, creationflags=DETACHED_FLAGS, startupinfo=_visible_startupinfo(), close_fds=True)
        return True
    except Exception as e:
        print(f"Direct exe launch failed for {exe_path}: {e}")

    # 3. PowerShell Start-Process fallback
    safe_exe = exe_path.replace("'", "''")
    if args:
        ps_args = ", ".join("'" + a.replace("'", "''") + "'" for a in args)
        ps_cmd = f"Start-Process -FilePath '{safe_exe}' -ArgumentList {ps_args} -WindowStyle Normal"
    else:
        ps_cmd = f"Start-Process -FilePath '{safe_exe}' -WindowStyle Normal"
    try:
        res = subprocess.run(
            ["powershell", "-NoProfile", "-WindowStyle", "Hidden", "-Command", ps_cmd],
            capture_output=True,
            text=True,
            timeout=6
        )
        return res.returncode == 0
    except Exception as e:
        print(f"Start-Process launch failed for {exe_path}: {e}")
        return False


def launch_app_once(name: str, appid: str = "", path: str = "", command_hint: str = "") -> (bool, str):
    """Safely and reliably launch an application on Windows exactly ONCE with debounce protection."""
    clean_name = re.sub(r"[^a-z0-9]", "", name.lower())
    clean_path = re.sub(r"[^a-z0-9]", "", (path or appid).lower())
    now = time.time()
    with _launch_lock:
        last_name = _launch_tracker.get(clean_name, 0.0)
        last_path = _launch_tracker.get(clean_path, 0.0) if clean_path else 0.0
        # Responsive debounce (0.7 seconds) prevents accidental double-clicks without blocking user actions
        if (now - last_name < 0.7) or (now - last_path < 0.7):
            return False, f"{name} is already opening."
        _launch_tracker[clean_name] = now
        if clean_path:
            _launch_tracker[clean_path] = now

    if platform.system() == "Windows":
        clean = name.lower()

        # PRIORITY 1: DEDICATED APP OVERRIDES (Runs BEFORE generic .lnk/file check so flags like --new-tab are applied!)
        
        # 1.1 Google Chrome: Always open a real new tab (or new window) even when already running
        if "chrome" in clean:
            chrome_candidates = [
                path if path and path.endswith(".exe") else None,
                r"C:\Program Files\Google\Chrome\Application\chrome.exe",
                r"C:\Program Files (x86)\Google\Chrome\Application\chrome.exe",
                os.path.expandvars(r"%LOCALAPPDATA%\Google\Chrome\Application\chrome.exe"),
                shutil.which("chrome.exe"),
                shutil.which("chrome")
            ]
            wants_new_window = "window" in command_hint.lower()
            chrome_args = ["--new-window", "chrome://newtab"] if wants_new_window else ["--new-tab", "chrome://newtab"]
            for ch in chrome_candidates:
                if ch and os.path.exists(ch):
                    if _launch_exe_detached(ch, chrome_args):
                        return True, "Opening Google Chrome (new window)." if wants_new_window else "Opening Google Chrome (new tab)."
            if path and os.path.exists(path):
                if _launch_windows(path):
                    return True, "Opening Google Chrome."

        # 1.2 Firefox: Handle Store Package AppID or standard exe
        if "firefox" in clean:
            firefox_candidates = [
                r"shell:AppsFolder\Mozilla.Firefox_n80bbvh6b1yt2!App",
                path if path and (os.path.exists(path) or "shell:" in path) else None,
                r"C:\Program Files\Mozilla Firefox\firefox.exe",
                r"C:\Program Files (x86)\Mozilla Firefox\firefox.exe",
                os.path.expandvars(r"%LOCALAPPDATA%\Mozilla Firefox\firefox.exe"),
                shutil.which("firefox.exe")
            ]
            for ff in firefox_candidates:
                if ff:
                    if ff.startswith("shell:"):
                        if _launch_windows(ff):
                            return True, "Opening Firefox."
                    elif os.path.exists(ff):
                        try:
                            subprocess.Popen([ff, "-new-tab"], creationflags=DETACHED_FLAGS, close_fds=True)
                            return True, "Opening Firefox (new tab)."
                        except Exception:
                            if _launch_windows(ff):
                                return True, "Opening Firefox."

        # 1.3 Visual Studio Code: Check user profile, start menu shortcut, and PATH
        if "code" in clean or "vscode" in clean:
            vscode_candidates = [
                os.path.expandvars(r"%LOCALAPPDATA%\Programs\Microsoft VS Code\Code.exe"),
                os.path.expandvars(r"%APPDATA%\Microsoft\Windows\Start Menu\Programs\Visual Studio Code\Visual Studio Code.lnk"),
                path if path and os.path.exists(path) else None,
                r"C:\Program Files\Microsoft VS Code\Code.exe",
                r"shell:AppsFolder\Microsoft.VisualStudioCode",
                shutil.which("code.cmd"),
                shutil.which("code.exe")
            ]
            for vc in vscode_candidates:
                if vc:
                    if vc.startswith("shell:"):
                        if _launch_windows(vc):
                            return True, "Opening Visual Studio Code."
                    elif os.path.exists(vc):
                        if vc.endswith(".exe"):
                            try:
                                subprocess.Popen([vc], creationflags=DETACHED_FLAGS, close_fds=True)
                                return True, "Opening Visual Studio Code."
                            except Exception:
                                pass
                        if _launch_windows(vc):
                            return True, "Opening Visual Studio Code."

        # 1.4 Unity Hub
        if "unity" in clean:
            unity_candidates = [
                r"C:\Program Files\Unity Hub\Unity Hub.exe",
                r"C:\ProgramData\Microsoft\Windows\Start Menu\Programs\Unity Hub.lnk",
                path if path and os.path.exists(path) else None,
                r"shell:AppsFolder\com.unity3d.unityhub",
                "unityhub:"
            ]
            for up in unity_candidates:
                if up and (os.path.exists(up) or "shell:" in up or up.endswith(":")):
                    if _launch_windows(up):
                        return True, "Opening Unity Hub."

        # 1.5 Notepad
        if "notepad" in clean:
            notepad_candidates = [
                "notepad.exe",
                r"C:\Windows\System32\notepad.exe",
                r"shell:AppsFolder\Microsoft.WindowsNotepad_8wekyb3d8bbwe!App",
                path if path and os.path.exists(path) else None
            ]
            for n_cmd in notepad_candidates:
                if n_cmd and (os.path.exists(n_cmd) or n_cmd.endswith(".exe") or "shell:" in n_cmd):
                    if _launch_windows(n_cmd):
                        return True, "Opening Notepad."

        # 1.6 Calculator
        if "calc" in clean:
            calc_candidates = [
                "calc.exe",
                "calculator:",
                r"shell:AppsFolder\Microsoft.WindowsCalculator_8wekyb3d8bbwe!App",
                r"C:\Windows\System32\calc.exe",
                path if path and os.path.exists(path) else None
            ]
            for c_cmd in calc_candidates:
                if c_cmd and (os.path.exists(c_cmd) or c_cmd.endswith(":") or c_cmd.endswith(".exe") or "shell:" in c_cmd):
                    if _launch_windows(c_cmd):
                        return True, "Opening Calculator."

        # 1.7 Paint
        if "paint" in clean:
            for p_cmd in ["mspaint.exe", r"C:\Windows\System32\mspaint.exe", path]:
                if p_cmd and (os.path.exists(p_cmd) or p_cmd.endswith(".exe")):
                    if _launch_windows(p_cmd):
                        return True, "Opening Paint."

        # 1.8 Microsoft Edge
        if "edge" in clean:
            for e_cmd in ["msedge.exe", "microsoft-edge:", path]:
                if e_cmd and (os.path.exists(e_cmd) or e_cmd.endswith(":") or e_cmd.endswith(".exe")):
                    if _launch_windows(e_cmd):
                        return True, "Opening Microsoft Edge."

        # 1.9 Microsoft Office (Word, Excel, PowerPoint, Outlook, OneNote, Teams)
        if "word" in clean:
            for w in [
                r"C:\Program Files\Microsoft Office\Root\Office16\WINWORD.EXE",
                r"C:\Program Files (x86)\Microsoft Office\Root\Office16\WINWORD.EXE",
                r"C:\ProgramData\Microsoft\Windows\Start Menu\Programs\Word.lnk",
                shutil.which("winword.exe"),
                "winword.exe",
                "ms-word:",
                path,
            ]:
                if w and w.lower().endswith(".exe") and os.path.exists(w):
                    if _launch_exe_detached(w):
                        return True, "Opening Word."
                elif w and (os.path.exists(w) or w.endswith(":") or w.endswith(".exe")):
                    if _launch_windows(w):
                        return True, "Opening Word."

        if "excel" in clean:
            for ex in [
                r"C:\Program Files\Microsoft Office\Root\Office16\EXCEL.EXE",
                r"C:\Program Files (x86)\Microsoft Office\Root\Office16\EXCEL.EXE",
                r"C:\ProgramData\Microsoft\Windows\Start Menu\Programs\Excel.lnk",
                shutil.which("excel.exe"),
                "excel.exe",
                "ms-excel:",
                path,
            ]:
                if ex and ex.lower().endswith(".exe") and os.path.exists(ex):
                    if _launch_exe_detached(ex):
                        return True, "Opening Excel."
                elif ex and (os.path.exists(ex) or ex.endswith(":") or ex.endswith(".exe")):
                    if _launch_windows(ex):
                        return True, "Opening Excel."

        if "powerpoint" in clean or "ppt" in clean:
            for p in [
                r"C:\Program Files\Microsoft Office\Root\Office16\POWERPNT.EXE",
                r"C:\Program Files (x86)\Microsoft Office\Root\Office16\POWERPNT.EXE",
                r"C:\ProgramData\Microsoft\Windows\Start Menu\Programs\PowerPoint.lnk",
                shutil.which("powerpnt.exe"),
                "powerpnt.exe",
                "ms-powerpoint:",
                path,
            ]:
                if p and p.lower().endswith(".exe") and os.path.exists(p):
                    if _launch_exe_detached(p):
                        return True, "Opening PowerPoint."
                elif p and (os.path.exists(p) or p.endswith(":") or p.endswith(".exe")):
                    if _launch_windows(p):
                        return True, "Opening PowerPoint."

        if "outlook" in clean:
            for o in [
                r"C:\Program Files\Microsoft Office\Root\Office16\OUTLOOK.EXE",
                r"C:\Program Files (x86)\Microsoft Office\Root\Office16\OUTLOOK.EXE",
                r"C:\ProgramData\Microsoft\Windows\Start Menu\Programs\Outlook (classic).lnk",
                r"C:\ProgramData\Microsoft\Windows\Start Menu\Programs\Outlook.lnk",
                shutil.which("outlook.exe"),
                "outlook.exe",
                "ms-outlook:",
                path,
            ]:
                if o and o.lower().endswith(".exe") and os.path.exists(o):
                    if _launch_exe_detached(o):
                        return True, "Opening Outlook."
                elif o and (os.path.exists(o) or o.endswith(":") or o.endswith(".exe")):
                    if _launch_windows(o):
                        return True, "Opening Outlook."

        if "onenote" in clean:
            for on in [
                r"C:\Program Files\Microsoft Office\Root\Office16\ONENOTE.EXE",
                r"C:\Program Files (x86)\Microsoft Office\Root\Office16\ONENOTE.EXE",
                r"C:\ProgramData\Microsoft\Windows\Start Menu\Programs\OneNote.lnk",
                "onenote:",
                path,
            ]:
                if on and on.lower().endswith(".exe") and os.path.exists(on):
                    if _launch_exe_detached(on):
                        return True, "Opening OneNote."
                elif on and (os.path.exists(on) or on.endswith(":")):
                    if _launch_windows(on):
                        return True, "Opening OneNote."

        if "teams" in clean:
            for tm in ["msteams.exe", "msteams:", r"shell:AppsFolder\MicrosoftTeams", path]:
                if tm and (os.path.exists(tm) or tm.endswith(":") or tm.endswith(".exe") or "shell:" in tm):
                    if _launch_windows(tm):
                        return True, "Opening Microsoft Teams."

        # 1.10 System Utilities & Tools
        if "terminal" in clean or clean == "wt":
            for term in ["wt.exe", r"shell:AppsFolder\Microsoft.WindowsTerminal_8wekyb3d8bbwe!App", path]:
                if term and (os.path.exists(term) or term.endswith(".exe") or "shell:" in term):
                    if _launch_windows(term):
                        return True, "Opening Windows Terminal."

        if "settings" in clean:
            if _launch_windows("ms-settings:"):
                return True, "Opening Windows Settings."

        if "task" in clean and "manager" in clean:
            if _launch_windows("taskmgr.exe"):
                return True, "Opening Task Manager."

        if "explorer" in clean or "file" in clean:
            if _launch_windows("explorer.exe"):
                return True, "Opening File Explorer."

        if "control" in clean:
            if _launch_windows("control.exe"):
                return True, "Opening Control Panel."

        if "camera" in clean:
            for cam in ["microsoft.windows.camera:", r"shell:AppsFolder\Microsoft.WindowsCamera_8wekyb3d8bbwe!App", path]:
                if cam and _launch_windows(cam):
                    return True, "Opening Camera."

        if "photos" in clean:
            for ph in ["ms-photos:", r"shell:AppsFolder\Microsoft.Windows.Photos_8wekyb3d8bbwe!App", path]:
                if ph and _launch_windows(ph):
                    return True, "Opening Photos."

        if "clock" in clean:
            for cl in ["ms-clock:", r"shell:AppsFolder\Microsoft.WindowsAlarms_8wekyb3d8bbwe!App", path]:
                if cl and _launch_windows(cl):
                    return True, "Opening Clock."

        if "store" in clean:
            for st in ["ms-windows-store:", r"shell:AppsFolder\Microsoft.WindowsStore_8wekyb3d8bbwe!App", path]:
                if st and _launch_windows(st):
                    return True, "Opening Microsoft Store."

        # PRIORITY 2: If valid file path or shortcut exists on disk (.lnk, .exe, etc.), launch directly!
        if path and (os.path.exists(path) or ":" in path or path.startswith("ms-")):
            if _launch_windows(path):
                return True, f"Opening {name}."

        # PRIORITY 3: If AppID is provided (e.g. from Get-StartApps)
        if appid:
            shell_target = f"shell:AppsFolder\\{appid}"
            if _launch_windows(shell_target):
                return True, f"Opening {name}."

        # PRIORITY 4: Try launching path or name directly if it exists or is an executable
        target = path or (f"{name}.exe" if not name.endswith(".exe") else name)
        if _launch_windows(target):
            return True, f"Opening {name}."

        return False, f"Could not launch {name}."

    elif platform.system() == "Darwin":
        try:
            subprocess.Popen(["open", "-a", name])
            return True, f"Opening {name}."
        except Exception as e:
            return False, str(e)
    else:
        try:
            subprocess.Popen([name.lower().replace(" ", "-")])
            return True, f"Opening {name}."
        except Exception as e:
            return False, str(e)


# ---------- SEARCH APPS ENDPOINT ----------
@app.get("/apps")
def get_apps(q: Optional[str] = ""):
    query = (q or "").strip()
    if not query:
        all_apps = get_installed_windows_apps()
        return {"apps": all_apps[:8]}
    results = search_installed_apps(query, limit=6)
    return {"apps": results}


def split_multi_app_commands(cmd: str) -> List[str]:
    """Split a command like 'open chrome, excel and vs code' into individual app targets."""
    cleaned = cmd.strip()
    stripped = re.sub(
        r"^(?:please\s+)?(?:can\s+you\s+)?(?:i\s+want\s+(?:you\s+)?to\s+)?(?:open|launch|start|run)(?:\s+up)?\s+",
        "",
        cleaned,
        flags=re.IGNORECASE
    ).strip()

    if re.search(r"^(?:snip\s+and\s+sketch)$", stripped, re.IGNORECASE):
        return [cleaned]

    parts = [p.strip() for p in re.split(r"\s*(?:,|\s+and\s+|\s*&\s*|\s*\+\s*)\s*", stripped) if p.strip()]
    cleaned_parts = []
    for p in parts:
        p = re.sub(r"^(?:also|then|please|open|launch|start|run)\s+", "", p, flags=re.IGNORECASE).strip()
        p = re.sub(r"[.!?]+$", "", p).strip()
        if p:
            cleaned_parts.append(p)
    return cleaned_parts if cleaned_parts else [cleaned]


def launch_multiple_apps(cmd: str, command_hint: str = "") -> Dict:
    """Search and launch one or multiple applications from a single command."""
    targets = split_multi_app_commands(cmd)
    launched = []
    not_found = []
    seen_names = set()

    for target in targets:
        matches = search_installed_apps(target, limit=3)
        if not matches:
            not_found.append(target)
            continue
        top_app = matches[0]
        app_key = top_app["name"].lower()
        if app_key in seen_names:
            continue
        seen_names.add(app_key)
        success, msg = launch_app_once(
            name=top_app["name"],
            appid=top_app.get("appid", ""),
            path=top_app.get("path", ""),
            command_hint=command_hint or cmd
        )
        launched.append({
            "app": top_app,
            "success": success,
            "message": msg,
            "related": matches[1:] if len(matches) > 1 else []
        })

    if not launched:
        missing_str = ", ".join(not_found) if not_found else cmd
        return {
            "status": "error",
            "message": f"There is no such application '{missing_str}' installed on this computer.",
            "launched": [],
            "not_found": not_found
        }

    names = [item["app"]["name"] for item in launched]
    if len(names) == 1 and not not_found:
        summary = launched[0]["message"]
    else:
        summary = f"Opening {', '.join(names)}."
        if not_found:
            summary += f" (Not found: {', '.join(not_found)})"

    return {
        "status": "success" if any(x["success"] for x in launched) else "info",
        "message": summary,
        "launched": launched,
        "not_found": not_found
    }


# ---------- OS COMMAND ENDPOINT ----------
@app.post("/command")
def run_command(req: CommandRequest):
    cmd = req.command.strip()
    if not cmd:
        return {"status": "error", "message": "Please say or type an app name to open."}

    batch = launch_multiple_apps(cmd, command_hint=cmd)
    if not batch["launched"]:
        return {
            "status": "error",
            "message": batch["message"]
        }

    first = batch["launched"][0]
    return {
        "status": batch["status"],
        "message": batch["message"],
        "app": first["app"],
        "apps": [item["app"] for item in batch["launched"]],
        "not_found": batch["not_found"],
        "related": first["related"]
    }
