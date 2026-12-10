import { useState, useRef, useEffect } from "react";
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import AsteroidAsh from "./AsteroidAsh"; /* Imported to reuse asteroid renderers */

// Web Speech API
const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;

const TerminalCodeBlock = ({ inline, className, children, ...props }) => {
  const match = /language-(\w+)/.exec(className || "");
  const [isEditing, setIsEditing] = useState(false);
  const [codeContent, setCodeContent] = useState(String(children).replace(/\n$/, ""));
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    setCodeContent(String(children).replace(/\n$/, ""));
  }, [children]);

  if (inline) {
    return <code className={className} {...props}>{children}</code>;
  }

  const handleCopy = () => {
    navigator.clipboard.writeText(codeContent);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  return (
    <div className="terminal-code-block">
      <div className="terminal-header">
        <span className="terminal-lang">{match ? match[1] : "code"}</span>
        <div className="terminal-actions">
          <button className="terminal-btn edit-btn" onClick={() => setIsEditing(!isEditing)} title="Edit Code">
            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" style={{ marginRight: '0.25rem' }}><path d="M12 20h9"></path><path d="M16.5 3.5a2.121 2.121 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5z"></path></svg>
            {isEditing ? "Save" : "Edit"}
          </button>
          <button className="terminal-btn copy-btn" onClick={handleCopy} title="Copy Code">
            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" style={{ marginRight: '0.25rem' }}><rect x="9" y="9" width="13" height="13" rx="2" ry="2"></rect><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"></path></svg>
            {copied ? "Copied!" : "Copy"}
          </button>
        </div>
      </div>
      {isEditing ? (
        <textarea
          className="terminal-editor"
          value={codeContent}
          onChange={(e) => setCodeContent(e.target.value)}
          spellCheck="false"
        />
      ) : (
        <pre className={className} {...props}>
          <code>{codeContent}</code>
        </pre>
      )}
    </div>
  );
};

export default function Chat({ chat, addMessage, createNewChat, addReminderFromChat, language = "en", t }) {
  const endRef = useRef(null);
  const textareaRef = useRef(null);
  const [input, setInput] = useState("");
  // Background Toggle
  const [showBackground, setShowBackground] = useState(false);

  // Speech Recognition (with live interim streaming & language sync)
  const [isListening, setIsListening] = useState(false);
  const recognitionRef = useRef(null);
  const baseInputRef = useRef("");
  const inputRef = useRef("");
  inputRef.current = input;

  // Auto-resize chat textarea up to 160px, then scroll
  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = "auto";
    const maxHeight = 160;
    const nextHeight = Math.min(el.scrollHeight, maxHeight);
    el.style.height = `${nextHeight}px`;
    el.style.overflowY = el.scrollHeight > maxHeight ? "auto" : "hidden";
  }, [input]);

  const speechLangMap = {
    en: "en-US",
    es: "es-ES",
    fr: "fr-FR",
    de: "de-DE",
    hi: "hi-IN"
  };

  useEffect(() => {
    if (SpeechRecognition) {
      const rec = new SpeechRecognition();
      rec.continuous = false;
      rec.interimResults = true;
      rec.maxAlternatives = 3;
      rec.lang = speechLangMap[language] || "en-US";

      rec.onresult = (event) => {
        let finalStr = "";
        let interimStr = "";
        for (let i = 0; i < event.results.length; i++) {
          const res = event.results[i];
          const text = res[0]?.transcript || "";
          if (res.isFinal) finalStr += text;
          else interimStr += text;
        }
        const combined = (finalStr + interimStr).trim();
        const prefix = baseInputRef.current.trim();
        setInput(prefix ? `${prefix} ${combined}`.trim() : combined);
      };

      rec.onend = () => setIsListening(false);
      rec.onerror = (event) => {
        setIsListening(false);
        if (event.error === "not-allowed" || event.error === "service-not-allowed") {
          alert("Microphone permission was denied. Please allow microphone access in your browser.");
        } else if (event.error === "audio-capture") {
          alert("No microphone was detected on this device.");
        }
      };

      recognitionRef.current = rec;
    }
    return () => {
      if (recognitionRef.current) {
        try { recognitionRef.current.abort(); } catch (e) {}
      }
    };
  }, [language]);

  const toggleListen = () => {
    if (!recognitionRef.current) {
      alert("Your browser does not support Speech Recognition.");
      return;
    }
    if (isListening) {
      recognitionRef.current.stop();
      setIsListening(false);
    } else {
      baseInputRef.current = inputRef.current;
      recognitionRef.current.lang = speechLangMap[language] || "en-US";
      try {
        recognitionRef.current.start();
        setIsListening(true);
      } catch (e) {
        setIsListening(false);
      }
    }
  };

  // Track if AI is typing to show a loader
  const [isTyping, setIsTyping] = useState(false);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [chat?.messages, isTyping]);

  // Speech Synthesis (Read Aloud)
  const [speakingIndex, setSpeakingIndex] = useState(null);

  const speakMessage = (textToRead, index) => {
    if (!('speechSynthesis' in window)) {
      alert("Your browser does not support text-to-speech audio.");
      return;
    }

    // Toggle off if clicking the currently playing message
    if (speakingIndex === index && window.speechSynthesis.speaking) {
      window.speechSynthesis.cancel();
      setSpeakingIndex(null);
      return;
    }

    window.speechSynthesis.cancel();

    // Strip markdown characters for natural speech
    const cleanText = textToRead
      .replace(/```[\s\S]*?```/g, "Code block omitted.")
      .replace(/`([^`]+)`/g, "$1")
      .replace(/[*_#~>]/g, "")
      .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
      .trim();

    const utterance = new SpeechSynthesisUtterance(cleanText);
    utterance.rate = 1.0;
    utterance.pitch = 1.0;

    utterance.onend = () => setSpeakingIndex(null);
    utterance.onerror = () => setSpeakingIndex(null);

    setSpeakingIndex(index);
    window.speechSynthesis.speak(utterance);
  };

  const PROMPT_CHIPS = [
    t ? t("chat_chip_recursion") : "Explain recursion simply",
    t ? t("chat_chip_debug") : "Debug this JavaScript snippet",
    t ? t("chat_chip_summarize") : "Summarize this article in 3 bullets"
  ];

  const handleChipClick = (chipText) => {
    setInput(chipText);
    sendMessage(chipText);
  };

  const sendMessage = async (overrideText) => {
    const textToSend = typeof overrideText === "string" ? overrideText : input;
    if (!textToSend.trim() || !chat) return;

    const currentInput = textToSend;
    addMessage(chat.id, { role: "user", text: currentInput });
    setInput("");
    setIsTyping(true);

    // Stop ongoing speech when a new prompt is asked
    if ('speechSynthesis' in window && window.speechSynthesis.speaking) {
      window.speechSynthesis.cancel();
      setSpeakingIndex(null);
    }

    // OFFLINE CAPABILITIES
    if (!navigator.onLine) {
      setTimeout(() => {
        let responseText = `I am currently fully offline and disconnected from my AI brain because there is no internet connection. I need the internet to generate responses, answer questions, or perform commands. I am *only* able to provide emergency contacts while offline. Please connect to Wi-Fi to chat with me properly.`;

        const lowerInput = currentInput.toLowerCase();
        // Regex to catch words like help, emergency, problem, danger, dying, accident, trouble, save me
        if (lowerInput.match(/\b(help|emergency|problem|danger|dying|accident|trouble|save|hurt)\b/) || lowerInput.includes("in a problem") || lowerInput.includes("need help")) {
          responseText = `⚠️ **EMERGENCY OFFLINE MODE INITIATED** ⚠️\n\nIt appears you are offline and in need of immediate assistance. Since I cannot connect to the internet to help you directly, **PLEASE DIAL YOUR LOCAL EMERGENCY NUMBER IMMEDIATELY**:\n\n📞 **USA/Canada**: 911\n📞 **UK**: 999\n📞 **Europe**: 112\n📞 **India**: 112\n📞 **Australia**: 000\n\nPlease find a human or use your phone's cellular network to call for help!`;
        } else if (lowerInput.match(/\b(hi|hello|hey)\b/)) {
          responseText = `Hello! As a reminder, I am currently offline and my AI features are disabled. I can only provide emergency numbers right now. Please reconnect to the internet!`;
        } else if (lowerInput.includes("who are you")) {
          responseText = `I am TaskPilot, but right now I am disconnected. Reconnect to the internet for my full capabilities!`;
        }

        addMessage(chat.id, { role: "ai", text: responseText });
        setIsTyping(false);
      }, 1000);
      return;
    }

    // ONLINE CAPABILITIES (To backend AI)
    try {
      const formattedHistory = chat.messages.map(m => ({
        role: m.role === "ai" ? "assistant" : "user",
        content: m.text
      }));

      const res = await fetch("http://127.0.0.1:8000/ask", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ message: currentInput, history: formattedHistory })
      });
      const data = await res.json();

      if (data.reply) {
        addMessage(chat.id, { role: "ai", text: data.reply });
      } else {
        addMessage(chat.id, { role: "ai", text: "Something went wrong on the server." });
      }

      // Automatically register scheduled reminders into the task & alarm system
      if (data.reminder && addReminderFromChat) {
        addReminderFromChat(data.reminder);
      }

      // If user attempted to open an app that is not installed on Windows
      if (data.app_error || (data.status === "error" && data.message)) {
        alert(`❌ No Application Found\n\n${data.message || data.reply || "There is no such application installed on this computer."}`);
      }
    } catch (err) {
      console.error("Fetch error:", err);
      // Fallback if backend is not running, but internet might be on
      addMessage(chat.id, { role: "ai", text: "I couldn't reach the AI server. Please make sure the Python backend is running on port 8000!" });
    } finally {
      setIsTyping(false);
    }
  };

  if (!chat) return null;

  return (
    <div className="chat-container" style={{ position: "relative" }}>
      {/* Background Asteroids inside Chat (Fidget Only) */}
      {showBackground && (
        <div style={{ position: "absolute", top: 0, left: 0, width: "100%", height: "100%", zIndex: 1, overflow: "hidden" }}>
          <AsteroidAsh isBackgroundOnly={true} />
        </div>
      )}

      <div className="main-content-wrapper" style={{ position: "relative", zIndex: 2, height: "100%" }}>
        {/* HEADER */}
        <div className="header-area fidget-header">
          <h2>{chat.title}</h2>
          <div style={{ display: 'flex', gap: '1rem', alignItems: 'center' }}>
            <button
              className="fidget-btn"
              onClick={() => setShowBackground(!showBackground)}
              title="Toggle Background Asteroids"
              style={{ background: 'transparent', color: 'var(--text-main)', border: '1px solid var(--glass-border)', padding: '0.25rem 0.75rem', borderRadius: '8px', cursor: 'pointer', fontFamily: "'Outfit', sans-serif" }}
            >
              {showBackground ? t("chat_hide_rocks") : t("chat_show_rocks")}
            </button>
            <button className="btn-primary fidget-scale" onClick={createNewChat}>
              {t("sidebar_new_chat")}
            </button>
          </div>
        </div>

        {/* BODY */}
        <div className="chat-body" style={{ background: "transparent" }}>
          {chat.messages.length === 0 ? (
            <div className="empty-chat fidget-bounce">
              <h3>{t("chat_welcome")}</h3>
              <p>{t("chat_welcome_sub")}</p>
            </div>
          ) : (
            chat.messages.map((m, i) => (
              <div key={i} className={`bubble ${m.role}`} style={{ position: "relative" }}>
                <ReactMarkdown
                  remarkPlugins={[remarkGfm]}
                  components={{
                    code: TerminalCodeBlock,
                    table: ({ node, ...props }) => (
                      <div className="markdown-table-wrap">
                        <table {...props} />
                      </div>
                    )
                  }}
                >
                  {m.text}
                </ReactMarkdown>

                {m.role === "ai" && (
                  <div className="bubble-actions">
                    <button
                      className={`read-aloud-btn ${speakingIndex === i ? 'speaking' : ''}`}
                      onClick={() => speakMessage(m.text, i)}
                      title={speakingIndex === i ? (t ? t("chat_stop_read") : "Stop Reading") : (t ? t("chat_read_aloud") : "Read Aloud")}
                    >
                      {speakingIndex === i ? (
                        <>
                          <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor">
                            <rect x="6" y="4" width="4" height="16"></rect>
                            <rect x="14" y="4" width="4" height="16"></rect>
                          </svg>
                          <span>{t ? t("chat_stop_read") : "Stop"}</span>
                        </>
                      ) : (
                        <>
                          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                            <polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"></polygon>
                            <path d="M19.07 4.93a10 10 0 0 1 0 14.14M15.54 8.46a5 5 0 0 1 0 7.07"></path>
                          </svg>
                          <span>{t ? t("chat_read_aloud") : "Read Aloud"}</span>
                        </>
                      )}
                    </button>
                  </div>
                )}
              </div>
            ))
          )}

          {isTyping && (
            <div className="bubble ai typing-indicator">
              <span></span><span></span><span></span>
            </div>
          )}
          <div ref={endRef} />
        </div>

        {/* PROMPT STARTER CHIPS */}
        <div className="prompt-chips-container">
          {PROMPT_CHIPS.map((chip, idx) => (
            <button
              key={idx}
              className="prompt-chip-btn"
              onClick={() => handleChipClick(chip)}
              title={`Ask: "${chip}"`}
            >
              <span>{chip}</span>
            </button>
          ))}
        </div>

        {/* INPUT */}
        <div className="chat-input-bar">
          <button className={`mic-btn ${isListening ? 'listening' : ''}`} onClick={toggleListen} title={t ? t("chat_voice_input") : "Voice Dictation"} style={{ flexShrink: 0 }}>
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M12 2a3 3 0 0 0-3 3v7a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3Z"></path><path d="M19 10v2a7 7 0 0 1-14 0v-2"></path><line x1="12" y1="19" x2="12" y2="22"></line></svg>
          </button>
          <textarea
            ref={textareaRef}
            rows={1}
            value={input}
            onChange={(e) => setInput(e.target.value)}
            placeholder={t("chat_input_placeholder")}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                sendMessage();
              }
            }}
            className="fidget-input chat-textarea"
          />
          <button onClick={() => sendMessage()} title={t("chat_send")} className="fidget-scale send-btn">
            <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><line x1="22" y1="2" x2="11" y2="13"></line><polygon points="22 2 15 22 11 13 2 9 22 2"></polygon></svg>
          </button>
        </div>
      </div>
    </div>
  );
}
