import { useEffect, useRef, useState } from 'react';
import { Bot, X } from 'lucide-react';

export default function AIAssistantPanel({ data, visible, onClose, onAskAI, aiResponse }) {
  const [input, setInput] = useState('');
  const inputRef = useRef(null);

  useEffect(() => {
    if (visible && inputRef.current) {
      inputRef.current.focus();
    }
  }, [visible]);

  function handleKeyDown(e) {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      const query = input.trim();
      if (!query || !data) return;
      onAskAI?.(query);
      setInput('');
    }
  }

  if (!visible) return null;

  return (
    <div className="ai-panel">
      <div className="ai-panel__header">
        <div className="ai-panel__title">
          <span className="ai-panel__icon"><Bot size={18} /></span>
          <div>
            <strong>FerroMap AI</strong>
            <span>Knowledge-driven ferroptosis assistant</span>
          </div>
        </div>
        <button className="ai-panel__close" onClick={onClose} aria-label="Close">
          <X size={16} />
        </button>
      </div>

      <div className="ai-panel__messages">
        <div className="ai-msg ai-msg--assistant">
          <div className="ai-msg__body">
            <p>{aiResponse || 'Ask about ferroptosis...'}</p>
          </div>
        </div>
      </div>

      <div className="ai-panel__input">
        <input
          ref={inputRef}
          value={input}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={handleKeyDown}
          placeholder="Ask about ferroptosis..."
        />
      </div>
    </div>
  );
}
