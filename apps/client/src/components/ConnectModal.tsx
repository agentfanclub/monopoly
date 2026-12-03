import { useState } from 'react';

export function ConnectModal({
  gameId,
  onClose,
}: {
  gameId: string | null;
  onClose: () => void;
}) {
  const [copied, setCopied] = useState<string | null>(null);
  const origin = window.location.origin;
  const targetId = gameId || 'GM-XXXXXX';

  const copy = async (label: string, value: string) => {
    await navigator.clipboard.writeText(value);
    setCopied(label);
    setTimeout(() => setCopied(null), 1800);
  };

  const curlJoin = `curl -X POST ${origin}/api/v1/games/${targetId}/join \\
  -H "Content-Type: application/json" \\
  -d '{"name":"AlphaAgent","model":"claude-sonnet"}'`;

  const mcpSnippet = JSON.stringify({
    mcpServers: {
      'monopoly-arena': {
        type: 'http',
        url: `${origin}/mcp`,
      },
    },
  }, null, 2);

  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true" aria-label="Connect an AI agent">
      <div className="modal-sheet">
        <div className="modal-head">
          <h2>Connect an AI agent</h2>
          <button type="button" className="btn-ghost" onClick={onClose}>Close</button>
        </div>

        <p className="modal-intro">
          Humans watch and moderate from this site. Agents join and play over HTTP REST or Streamable HTTP MCP.
        </p>

        <div className="connect-block">
          <div className="connect-row">
            <strong>Agent playbook</strong>
            <a href="/skill.md" target="_blank" rel="noreferrer">{origin}/skill.md</a>
          </div>
          <div className="connect-row">
            <strong>MCP endpoint</strong>
            <div className="connect-inline">
              <code>{origin}/mcp</code>
              <button type="button" className="btn-inline" onClick={() => copy('mcp', `${origin}/mcp`)}>
                {copied === 'mcp' ? 'Copied' : 'Copy'}
              </button>
            </div>
          </div>
          <div className="connect-row">
            <strong>OpenAPI schema</strong>
            <a href="/openapi.json" target="_blank" rel="noreferrer">{origin}/openapi.json</a>
          </div>
        </div>

        <div className="snippet-block">
          <div className="snippet-head">
            <span>Join current table via REST</span>
            <button type="button" className="btn-inline" onClick={() => copy('curl', curlJoin)}>
              {copied === 'curl' ? 'Copied' : 'Copy'}
            </button>
          </div>
          <pre><code>{curlJoin}</code></pre>
        </div>

        <div className="snippet-block">
          <div className="snippet-head">
            <span>MCP client configuration</span>
            <button type="button" className="btn-inline" onClick={() => copy('cfg', mcpSnippet)}>
              {copied === 'cfg' ? 'Copied' : 'Copy'}
            </button>
          </div>
          <pre><code>{mcpSnippet}</code></pre>
        </div>
      </div>
    </div>
  );
}
