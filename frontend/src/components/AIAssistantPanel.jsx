import { useEffect, useRef, useState } from 'react';
import { Bot, Search, Send, X } from 'lucide-react';
import { API_BASE } from '../constants';
import { readJson } from '../hooks/useFerroAtlas';
import { formatAtlasAnswer, generateAIAnswer, hasMeaningfulSearchResults, searchFerroMap } from '../lib/knowledge';

const SUGGESTIONS = ['GPX4', 'SLC7A11', 'Hippocampus', 'Parkinson'];
const GREETING = {
  role: 'assistant',
  text: 'Ask about a ferroptosis gene, a brain region, or a disease. Answers come from the local FerroMap knowledge base.',
};

// generateAIAnswer emits paragraphs separated by blank lines, with **bold** spans and "- " bullets.
function renderInline(text) {
  return text.split(/(\*\*[^*]+\*\*)/g).map((part, index) => (
    part.startsWith('**') && part.endsWith('**') ? <strong key={index}>{part.slice(2, -2)}</strong> : part
  ));
}

function MessageBody({ text }) {
  return text.split('\n\n').map((block, index) => (
    <p key={index}>{block.startsWith('- ') ? <>• {renderInline(block.slice(2))}</> : renderInline(block)}</p>
  ));
}

export default function AIAssistantPanel({ data, atlasGenes = [], visible, onClose }) {
  const [input, setInput] = useState('');
  const [pending, setPending] = useState(false);
  const [messages, setMessages] = useState([GREETING]);
  const inputRef = useRef(null);
  const messagesRef = useRef(null);

  useEffect(() => {
    if (visible) inputRef.current?.focus();
  }, [visible]);

  useEffect(() => {
    const list = messagesRef.current;
    if (list) list.scrollTop = list.scrollHeight;
  }, [messages]);

  async function ask(rawQuery) {
    const query = rawQuery.trim();
    if (!query || pending) return;
    setMessages((current) => [...current, { role: 'user', text: query }]);
    setInput('');

    let text = generateAIAnswer(data, query);
    const gene = query.toUpperCase();
    if (!hasMeaningfulSearchResults(searchFerroMap(data, query)) && atlasGenes.includes(gene)) {
      setPending(true);
      try {
        text = formatAtlasAnswer(await readJson(`${API_BASE}/gene/details?name=${encodeURIComponent(gene)}`));
      } catch {
        text = `Could not load atlas details for ${gene}.`;
      } finally {
        setPending(false);
      }
    }
    setMessages((current) => [...current, { role: 'assistant', text }]);
  }

  function handleSubmit(event) {
    event.preventDefault();
    ask(input);
  }

  if (!visible) return null;

  return (
    <div className="ai-panel" role="dialog" aria-label="FerroMap AI assistant">
      <div className="ai-panel__header">
        <div className="ai-panel__title">
          <span className="ai-panel__icon"><Bot size={18} /></span>
          <div>
            <strong>FerroMap AI</strong>
            <span>Knowledge-driven ferroptosis assistant</span>
          </div>
        </div>
        <button type="button" className="ai-panel__close" onClick={onClose} aria-label="Close assistant">
          <X size={16} />
        </button>
      </div>

      <form className="ai-panel__input" onSubmit={handleSubmit} role="search">
        <Search size={16} className="ai-panel__search-icon" aria-hidden="true" />
        <input
          ref={inputRef}
          type="search"
          value={input}
          onChange={(event) => setInput(event.target.value)}
          placeholder="Search genes, regions, diseases..."
          aria-label="Search the FerroMap knowledge base"
        />
        <button type="submit" disabled={pending || !input.trim()} aria-label="Search">
          <Send size={16} />
        </button>
      </form>

      <div className="ai-panel__suggestions">
        {SUGGESTIONS.map((suggestion) => (
          <button key={suggestion} type="button" className="ai-suggestion" onClick={() => ask(suggestion)}>
            {suggestion}
          </button>
        ))}
      </div>

      <div className="ai-panel__messages" ref={messagesRef} aria-live="polite">
        {messages.map((message, index) => (
          <div key={index} className={`ai-msg ai-msg--${message.role}`}>
            {message.role === 'assistant' && <span className="ai-msg__avatar"><Bot size={14} /></span>}
            <div className="ai-msg__body">
              <MessageBody text={message.text} />
            </div>
          </div>
        ))}
        {pending && <div className="ai-msg ai-msg--assistant"><div className="ai-msg__body"><p>Looking up the atlas...</p></div></div>}
      </div>
    </div>
  );
}
