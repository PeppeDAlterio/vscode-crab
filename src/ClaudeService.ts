import { spawn, ChildProcess } from 'child_process';
import { execSync } from 'child_process';
import { ModelConfig, ModelOption } from './types';

export interface ClaudeStreamEvent {
  type: 'text' | 'done' | 'error';
  content: string;
}

export class ClaudeService {
  private claudePath: string | null = null;
  private cachedModels: ModelOption[] | null = null;

  findClaude(): string {
    if (this.claudePath) return this.claudePath;
    try {
      this.claudePath = execSync('which claude', { encoding: 'utf-8' }).trim();
      return this.claudePath;
    } catch {
      throw new Error('Claude CLI not found. Install it with: npm install -g @anthropic-ai/claude-code');
    }
  }

  /**
   * Discover available models by probing the CLI with each alias.
   * Returns ModelOption[] with resolved display labels. Cached per session.
   */
  async discoverModels(): Promise<ModelOption[]> {
    if (this.cachedModels) return this.cachedModels;

    const aliases = ['sonnet', 'opus', 'haiku', 'claude-opus-4-6[1m]'];
    const results: ModelOption[] = [];
    const claude = this.findClaude();
    for (const alias of aliases) {
      try {
        const raw = await new Promise<string>((resolve, reject) => {
          const proc = spawn(claude, [
            '--print', '--output-format', 'json', '--model', alias, '--effort', 'low',
          ], { stdio: ['pipe', 'pipe', 'pipe'], env: { ...process.env } });

          let stdout = '';
          proc.stdout.on('data', (d: Buffer) => { stdout += d.toString(); });
          proc.on('close', (code) => code === 0 ? resolve(stdout) : reject(new Error(`exit ${code}`)));
          proc.on('error', reject);
          proc.stdin.write('hi');
          proc.stdin.end();
        });

        const parsed = JSON.parse(raw);
        const modelUsage = parsed.modelUsage || {};
        const modelId = Object.keys(modelUsage)[0];
        if (!modelId) continue;

        const info = modelUsage[modelId];
        const ctxK = info.contextWindow ? `${Math.round(info.contextWindow / 1000)}K` : '';
        const label = this.buildDisplayLabel(modelId, ctxK);

        results.push({ alias, displayLabel: label });
      } catch {
        // Model unavailable, skip
      }
    }

    this.cachedModels = results;
    return results;
  }

  private buildDisplayLabel(modelId: string, contextSize: string): string {
    // Parse "claude-sonnet-4-6" → "Sonnet 4.6"
    // Parse "claude-opus-4-6[1m]" → "Opus 4.6"
    // Parse "claude-haiku-4-5-20251001" → "Haiku 4.5"
    const cleaned = modelId.replace(/\[.*\]/, ''); // strip [1m] etc.
    const match = cleaned.match(/^claude-(\w+)-(\d+)-(\d+)/);
    if (match) {
      const family = match[1].charAt(0).toUpperCase() + match[1].slice(1);
      const version = `${match[2]}.${match[3]}`;
      return contextSize ? `${family} ${version} (${contextSize})` : `${family} ${version}`;
    }
    return contextSize ? `${modelId} (${contextSize})` : modelId;
  }

  /**
   * Non-streaming: send prompt, get full response.
   */
  async sendMessage(prompt: string, modelConfig?: ModelConfig): Promise<string> {
    const claude = this.findClaude();
    return new Promise((resolve, reject) => {
      const args = ['--print', '--output-format', 'json'];
      if (modelConfig?.modelAlias) {
        args.push('--model', modelConfig.modelAlias);
      }
      if (modelConfig?.effort) {
        args.push('--effort', modelConfig.effort);
      }
      const proc = spawn(claude, args, {
        stdio: ['pipe', 'pipe', 'pipe'],
        env: { ...process.env },
      });

      let stdout = '';
      let stderr = '';

      proc.stdout.on('data', (data: Buffer) => { stdout += data.toString(); });
      proc.stderr.on('data', (data: Buffer) => { stderr += data.toString(); });

      proc.on('close', (code) => {
        if (code !== 0) {
          reject(new Error(`Claude CLI exited with code ${code}: ${stderr}`));
          return;
        }
        try {
          const result = JSON.parse(stdout);
          if (result.is_error) {
            reject(new Error(result.result || 'Claude returned an error'));
          } else {
            resolve(result.result || '');
          }
        } catch {
          // If JSON parsing fails, return raw stdout
          resolve(stdout.trim());
        }
      });

      proc.on('error', (err) => reject(err));

      proc.stdin.write(prompt);
      proc.stdin.end();
    });
  }

  /**
   * Streaming: spawn claude and call onChunk with text as it arrives.
   * Returns the full accumulated text on completion.
   */
  streamMessage(
    prompt: string,
    onChunk: (text: string) => void,
    onDone: (fullText: string) => void,
    onError: (error: string) => void,
    modelConfig?: ModelConfig,
  ): ChildProcess {
    const claude = this.findClaude();
    const args = ['--print', '--output-format', 'stream-json', '--verbose'];
    if (modelConfig?.modelAlias) {
      args.push('--model', modelConfig.modelAlias);
    }
    if (modelConfig?.effort) {
      args.push('--effort', modelConfig.effort);
    }
    const proc = spawn(claude, args, {
      stdio: ['pipe', 'pipe', 'pipe'],
      env: { ...process.env },
    });

    let fullText = '';
    let buffer = '';

    proc.stdout.on('data', (data: Buffer) => {
      buffer += data.toString();
      const lines = buffer.split('\n');
      // Keep the last incomplete line in buffer
      buffer = lines.pop() || '';

      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed) continue;
        try {
          const event = JSON.parse(trimmed);
          if (event.type === 'assistant' && event.message?.content) {
            for (const block of event.message.content) {
              if (block.type === 'text' && block.text) {
                fullText = block.text;
                onChunk(fullText);
              }
            }
          } else if (event.type === 'result') {
            if (event.result) {
              fullText = event.result;
            }
          }
        } catch {
          // Skip unparseable lines
        }
      }
    });

    proc.stderr.on('data', (data: Buffer) => {
      const msg = data.toString().trim();
      if (msg) {
        console.warn('[ClaudeService stderr]', msg);
      }
    });

    proc.on('close', (code) => {
      // Process any remaining buffer
      if (buffer.trim()) {
        try {
          const event = JSON.parse(buffer.trim());
          if (event.type === 'result' && event.result) {
            fullText = event.result;
          }
        } catch {
          // ignore
        }
      }

      if (code !== 0 && !fullText) {
        onError(`Claude CLI exited with code ${code}`);
      } else {
        onDone(fullText);
      }
    });

    proc.on('error', (err) => {
      onError(err.message);
    });

    proc.stdin.write(prompt);
    proc.stdin.end();

    return proc;
  }
}
