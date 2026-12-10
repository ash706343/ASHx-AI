import { useState, useEffect, useRef } from "react";
import Sidebar from "./components/Sidebar";
import Chat from "./components/Chat";
import Tasks from "./components/Tasks";
import AsteroidAsh from "./components/AsteroidAsh";
import SpaceBackground from "./components/SpaceBackground";
import Settings from "./components/Settings";
import { translations } from "./translations";
import { 
  alarmEngine, 
  sendWindowsNotification, 
  requestWindowsNotificationPermission, 
  parseTimeToMinutes,
  minutesToHHMM 
} from "./utils/alarmManager";
import { exportChatToPdf } from "./utils/pdfExport";
import "./App.css";
import "./index.css";

export default function App() {
  const [theme, setTheme] = useState(() => localStorage.getItem("taskpilot_theme") || "dark");
  const [section, setSection] = useState(() => localStorage.getItem("taskpilot_section") || "chat");
  const [language, setLanguage] = useState(() => localStorage.getItem("myai_lang") || "en");

  const t = (key) => {
    return translations[language]?.[key] || translations['en'][key] || key;
  };

  // Multiple Chats State (persisted in localStorage)
  const [chats, setChats] = useState(() => {
    try {
      const saved = localStorage.getItem("taskpilot_chats");
      if (saved) {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed) && parsed.length > 0) return parsed;
      }
    } catch (e) {
      console.error("Failed to load chats from local storage", e);
    }
    return [
      { id: Date.now(), title: "New Chat", messages: [{ role: "ai", text: "Hello! I am TaskPilot. How can I assist you today?" }] }
    ];
  });

  const [activeChatId, setActiveChatId] = useState(() => {
    try {
      const savedId = localStorage.getItem("taskpilot_active_chat");
      if (savedId) {
        const parsedId = JSON.parse(savedId);
        if (chats.some(c => c.id === parsedId)) return parsedId;
      }
    } catch (e) {}
    return chats[0].id;
  });

  const [isChatListOpen, setIsChatListOpen] = useState(() => {
    try {
      const saved = localStorage.getItem("taskpilot_chat_list_open");
      if (saved !== null) return JSON.parse(saved);
    } catch (e) {}
    return true;
  });

  // Centralized Tasks & Reminders State (persisted in localStorage + backend sync)
  const [tasks, setTasks] = useState(() => {
    try {
      const saved = localStorage.getItem("taskpilot_tasks");
      if (saved) return JSON.parse(saved);
    } catch (e) {
      console.error("Failed to load tasks from local storage", e);
    }
    return [
      { id: 1, text: "Try out the new dark mode", done: false, time: "" },
      { id: 2, text: "Ask the AI a complex question", done: true, time: "" }
    ];
  });

  // Active Alarm State (when an alarm is actively ringing)
  const [activeAlarm, setActiveAlarm] = useState(null);

  // Sync tasks to localStorage
  useEffect(() => {
    localStorage.setItem("taskpilot_tasks", JSON.stringify(tasks));
  }, [tasks]);

  // Request Windows notification permission on startup
  useEffect(() => {
    requestWindowsNotificationPermission();
  }, []);

  // Fetch persisted tasks from backend on mount
  useEffect(() => {
    fetch("http://127.0.0.1:8000/tasks")
      .then(res => res.json())
      .then(backendTasks => {
        if (Array.isArray(backendTasks) && backendTasks.length > 0) {
          // Merge or set tasks
          setTasks(backendTasks);
        }
      })
      .catch(() => {
        // Backend not reachable, using localStorage
      });
  }, []);

  // GLOBAL ALARM WATCHER LOOP: Runs continuously even when tab is in background!
  useEffect(() => {
    const checkAlarms = () => {
      const now = new Date();
      const currentMins = now.getHours() * 60 + now.getMinutes();

      tasks.forEach((task, idx) => {
        if (!task.done && task.time) {
          const taskMins = parseTimeToMinutes(task.time);

          if (taskMins !== null) {
            // 1 Minute Prior Warning (Windows Notification)
            if (taskMins - currentMins === 1 && !task.warned) {
              sendWindowsNotification(
                `🕒 Upcoming in 1 Min: ${task.text}`,
                `Your task "${task.text}" is scheduled for ${task.time}.`,
                `warn-${task.id || idx}`
              );
              setTasks(prev => {
                const updated = [...prev];
                if (updated[idx]) updated[idx].warned = true;
                return updated;
              });
            }

            // Exact or Due Alarm Match (fires if current minute matches or up to 3 mins past due)
            const diff = currentMins - taskMins;
            const isDue = (diff >= 0 && diff <= 3) || (diff < 0 && (currentMins + 1440 - taskMins) <= 3);
            if (isDue && !task.alarmPlayed) {
              // 1. Play Piercing Urgent Alarm Audio continuously until turned off
              alarmEngine.startAlarm();

              // 2. Dispatch persistent Windows Notification to Action Center
              sendWindowsNotification(
                `⏰ ALARM: It is time to: ${task.text}`,
                `Task scheduled for ${task.time}. Click to turn off alarm.`,
                `alarm-${task.id || idx}-${task.time}`,
                () => {
                  stopActiveAlarm();
                }
              );

              // 3. Set Active Alarm Modal
              setActiveAlarm({
                task,
                time: task.time,
                index: idx
              });

              // 4. Mark task as alarmPlayed
              setTasks(prev => {
                const updated = [...prev];
                if (updated[idx]) {
                  updated[idx].alarmPlayed = true;
                }
                return updated;
              });
            }
          }
        }
      });
    };

    // Run alarm check every 4 seconds
    const interval = setInterval(checkAlarms, 4000);
    return () => clearInterval(interval);
  }, [tasks]);

  const stopActiveAlarm = () => {
    alarmEngine.stopAlarm();
    setActiveAlarm(null);
  };

  const snoozeActiveAlarm = (minutes = 5) => {
    alarmEngine.stopAlarm();
    if (activeAlarm && activeAlarm.task) {
      if (activeAlarm.index !== -1) {
        const now = new Date();
        const newMins = (now.getHours() * 60 + now.getMinutes() + minutes) % (24 * 60);
        const newTime = minutesToHHMM(newMins);

        setTasks(prev => prev.map(t => {
          if (t.id === activeAlarm.task.id || t.text === activeAlarm.task.text) {
            return { ...t, time: newTime, alarmPlayed: false, warned: false };
          }
          return t;
        }));
      }
    }
    setActiveAlarm(null);
  };

  const triggerTestAlarm = () => {
    // 1. Play continuous alarm sound until stopped
    alarmEngine.startAlarm();

    // 2. Dispatch persistent Windows Notification to Action Center
    sendWindowsNotification(
      "🔔 TaskPilot Alarm & Notification Test",
      "Testing continuous alarm sound and notification. Click to turn off.",
      `alarm-test-${Date.now()}`,
      () => {
        stopActiveAlarm();
      }
    );

    // 3. Pop out the full-screen modal & floating banner with Snooze and Turn Off
    setActiveAlarm({
      task: { text: "⚡ Test Alarm: Urgent Task Reminder!", id: "test-task" },
      time: "NOW",
      index: -1
    });
  };

  // Keyboard shortcut: Press Escape to turn off active alarm
  useEffect(() => {
    const handleKeyDown = (e) => {
      if (e.key === "Escape" && activeAlarm) {
        stopActiveAlarm();
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [activeAlarm]);

  useEffect(() => {
    document.body.className = theme;
    localStorage.setItem("taskpilot_theme", theme);
  }, [theme]);

  useEffect(() => {
    localStorage.setItem("taskpilot_section", section);
  }, [section]);

  useEffect(() => {
    localStorage.setItem("myai_lang", language);
  }, [language]);

  useEffect(() => {
    try {
      localStorage.setItem("taskpilot_chats", JSON.stringify(chats));
    } catch (e) {
      console.error("Failed to save chats to local storage", e);
    }
  }, [chats]);

  useEffect(() => {
    localStorage.setItem("taskpilot_active_chat", JSON.stringify(activeChatId));
  }, [activeChatId]);

  useEffect(() => {
    localStorage.setItem("taskpilot_chat_list_open", JSON.stringify(isChatListOpen));
  }, [isChatListOpen]);

  const activeChat = chats.find(c => c.id === activeChatId) || chats[0];

  const createNewChat = () => {
    const newChat = {
      id: Date.now(),
      title: "New Chat",
      messages: [{ role: "ai", text: "Hello! I am TaskPilot. Let's start a new conversation." }]
    };
    setChats([newChat, ...chats]);
    setActiveChatId(newChat.id);
    setSection("chat");
    setIsChatListOpen(true);
  };

  const deleteChat = (e, id) => {
    e.stopPropagation();
    const updated = chats.filter(c => c.id !== id);
    if (updated.length === 0) {
      const fresh = { id: Date.now(), title: "New Chat", messages: [{ role: "ai", text: "Hello!" }] };
      setChats([fresh]);
      setActiveChatId(fresh.id);
    } else {
      setChats(updated);
      if (activeChatId === id) setActiveChatId(updated[0].id);
    }
  };

  const renameChat = (e, id, newTitle) => {
    e.stopPropagation();
    if (!newTitle.trim()) return;
    setChats(chats.map(c => c.id === id ? { ...c, title: newTitle } : c));
  };

  const exportPDF = (e, chat) => {
    e.stopPropagation();
    exportChatToPdf(chat);
  };

  const addMessage = (chatId, newMessage) => {
    setChats(prevChats => prevChats.map(c => {
      if (c.id === chatId) {
        let newTitle = c.title;
        if (c.title === "New Chat" && newMessage.role === "user" && c.messages.length === 1) {
          newTitle = newMessage.text.slice(0, 20) + (newMessage.text.length > 20 ? "..." : "");
        }
        return { ...c, title: newTitle, messages: [...c.messages, newMessage] };
      }
      return c;
    }));
  };

  // Task Helper functions
  const addTask = (text, time = "") => {
    if (!text.trim()) return;
    const newTask = {
      id: Date.now(),
      text: text.trim(),
      time: time || "",
      done: false,
      alarmPlayed: false,
      warned: false
    };
    setTasks(prev => [newTask, ...prev]);

    // Also sync to backend
    fetch("http://127.0.0.1:8000/tasks", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ task: text.trim(), remind_at: time || "" })
    }).catch(() => {});
  };

  const addReminderFromChat = (reminder) => {
    if (!reminder || !reminder.text) return;
    addTask(reminder.text, reminder.time || "");
  };

  const toggleTask = (indexOrId) => {
    setTasks(prev => prev.map((t, i) => {
      if (t.id === indexOrId || i === indexOrId) {
        const nextDone = !t.done;
        // Sync to backend
        if (t.id) {
          fetch(`http://127.0.0.1:8000/tasks/${t.id}/toggle`, { method: "POST" }).catch(() => {});
        }
        return { ...t, done: nextDone };
      }
      return t;
    }));
  };

  const deleteTask = (indexOrId) => {
    const taskToDelete = tasks.find((t, i) => t.id === indexOrId || i === indexOrId);
    if (taskToDelete && taskToDelete.id) {
      fetch(`http://127.0.0.1:8000/tasks/${taskToDelete.id}`, { method: "DELETE" }).catch(() => {});
    }
    setTasks(prev => prev.filter((t, i) => t.id !== indexOrId && i !== indexOrId));
  };

  const editTask = (indexOrId, newText) => {
    if (!newText.trim()) return;
    setTasks(prev => prev.map((t, i) => {
      if (t.id === indexOrId || i === indexOrId) {
        return { ...t, text: newText.trim() };
      }
      return t;
    }));
  };

  return (
    <div className={`app ${theme}`}>
      <SpaceBackground />
      {/* 1. FULL-SCREEN ALARM POP-OUT MODAL DIALOG WITH SNOOZE AND TURN OFF */}
      {activeAlarm && (
        <div className="alarm-modal-backdrop" onClick={stopActiveAlarm}>
          <div className="alarm-modal-box" onClick={(e) => e.stopPropagation()}>
            <div className="alarm-modal-bell">⏰</div>
            <div className="alarm-modal-title">{t("alarm_modal_title")}</div>
            <div className="alarm-modal-time">{t("alarm_modal_scheduled")} {activeAlarm.time}</div>
            <div className="alarm-modal-task">
              {activeAlarm.task?.text || "Scheduled Reminder Task"}
            </div>
            <div className="alarm-modal-actions">
              <button 
                className="alarm-modal-snooze-btn" 
                onClick={() => snoozeActiveAlarm(5)}
                title="Delay alarm for 5 minutes"
              >
                {t("alarm_modal_snooze")}
              </button>
              <button 
                className="alarm-modal-stop-btn" 
                onClick={stopActiveAlarm}
                title="Turn off alarm immediately"
              >
                {t("alarm_modal_turn_off")}
              </button>
            </div>
            <div className="alarm-modal-hint">
              {t("alarm_modal_hint")}
            </div>
          </div>
        </div>
      )}

      {/* 2. PERSISTENT FLOATING BANNER */}
      {activeAlarm && (
        <div className="active-alarm-banner">
          <div className="alarm-banner-pulse">⏰</div>
          <div className="alarm-banner-info">
            <h4>{t("alarm_banner_ringing")} ({activeAlarm.time})</h4>
            <p>{activeAlarm.task?.text}</p>
          </div>
          <div className="alarm-banner-actions">
            <button className="alarm-btn snooze-btn" onClick={() => snoozeActiveAlarm(5)}>
              {t("alarm_banner_snooze")}
            </button>
            <button className="alarm-btn stop-btn" onClick={stopActiveAlarm} title="Turn off alarm sound (or press Esc)">
              {t("alarm_banner_turn_off")}
            </button>
          </div>
        </div>
      )}

      <Sidebar
        theme={theme}
        setTheme={setTheme}
        section={section}
        setSection={setSection}
        chats={chats}
        activeChatId={activeChatId}
        setActiveChatId={setActiveChatId}
        isChatListOpen={isChatListOpen}
        setIsChatListOpen={setIsChatListOpen}
        deleteChat={deleteChat}
        renameChat={renameChat}
        exportPDF={exportPDF}
        tasks={tasks}
        t={t}
      />

      <main className="main fidget-container">
        <div key={section} className="main-content-wrapper section-stage" style={{ height: "100%" }}>
          {section === "chat" ? (
            <Chat
              chat={activeChat}
              addMessage={addMessage}
              createNewChat={createNewChat}
              addReminderFromChat={addReminderFromChat}
              language={language}
              t={t}
            />
          ) : section === "tasks" ? (
            <Tasks
              tasks={tasks}
              addTask={addTask}
              toggleTask={toggleTask}
              deleteTask={deleteTask}
              editTask={editTask}
              triggerTestAlarm={triggerTestAlarm}
              language={language}
              t={t}
            />
          ) : section === "game" ? (
            <AsteroidAsh />
          ) : section === "settings" ? (
            <Settings
              theme={theme}
              setTheme={setTheme}
              language={language}
              setLanguage={setLanguage}
              t={t}
            />
          ) : null}
        </div>
      </main>
    </div>
  );
}
