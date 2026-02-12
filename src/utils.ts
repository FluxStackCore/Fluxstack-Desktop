/**
 * FluxStack Desktop Utilities
 * High-level functions for desktop application development
 */

import './types';

// CDP event callback management
interface CDPEventSubscription {
  unsubscribe: () => void;
}

// Browser instance type from inject.ts
interface FluxDesktopWindow {
  window: {
    eval: (func: string | Function) => Promise<any>;
  };
  ipc: IPCApi;
  cdp: {
    send: (method: string, params?: Record<string, any>) => Promise<any>;
    onEvent?: (callback: (msg: { method: string; params: Record<string, any> }) => void) => void;
  };
  close: () => void;
}

interface IPCApi {
  on: (type: string, callback: (data: any) => any | Promise<any>) => void;
  removeListener: (type: string, callback: (data: any) => any | Promise<any>) => boolean;
  send: (type: string, data: any, id?: string) => Promise<any>;
}

/**
 * Console message from CDP Runtime.consoleAPICalled
 */
export interface ConsoleMessage {
  type: string;
  args: Array<{ type: string; value?: any; description?: string }>;
  timestamp: number;
}

/**
 * Network request from CDP Network.requestWillBeSent
 */
export interface NetworkRequest {
  requestId: string;
  url: string;
  method: string;
  headers: Record<string, string>;
  timestamp: number;
}

/**
 * Screenshot options
 */
export interface ScreenshotOptions {
  /** Output file path (optional - returns base64 if not provided) */
  path?: string;
  /** Image format */
  format?: 'png' | 'jpeg' | 'webp';
  /** Image quality (0-100, only for jpeg/webp) */
  quality?: number;
  /** Capture full page (scrollable content) */
  fullPage?: boolean;
  /** Clip area */
  clip?: {
    x: number;
    y: number;
    width: number;
    height: number;
  };
}

/**
 * Window state management
 */
export interface WindowState {
  minimized: boolean;
  maximized: boolean;
  fullscreen: boolean;
  bounds: {
    x: number;
    y: number;
    width: number;
    height: number;
  };
}

/**
 * Notification options
 */
export interface NotificationOptions {
  title: string;
  body?: string;
  icon?: string;
  tag?: string;
  requireInteraction?: boolean;
  silent?: boolean;
}

/**
 * File dialog options
 */
export interface FileDialogOptions {
  title?: string;
  defaultPath?: string;
  filters?: Array<{
    name: string;
    extensions: string[];
  }>;
  properties?: ('openFile' | 'openDirectory' | 'multiSelections' | 'showHiddenFiles')[];
}

// --- Input validation helpers ---

const ALLOWED_URL_PROTOCOLS = new Set(['http:', 'https:', 'file:']);

function validateUrl(url: string): void {
  try {
    const parsed = new URL(url);
    if (!ALLOWED_URL_PROTOCOLS.has(parsed.protocol)) {
      throw new Error(`URL protocol "${parsed.protocol}" is not allowed. Use http:, https:, or file:`);
    }
  } catch (error) {
    if (error instanceof TypeError) {
      throw new Error(`Invalid URL: "${url}"`);
    }
    throw error;
  }
}

function validateFilePath(filePath: string): void {
  // Prevent path traversal attacks
  const normalized = filePath.replace(/\\/g, '/');
  if (normalized.includes('..')) {
    throw new Error(`Path traversal detected in file path: "${filePath}"`);
  }
}

const SENSITIVE_ENV_PREFIXES = ['AWS_', 'GITHUB_TOKEN', 'NPM_TOKEN', 'SECRET', 'PASSWORD', 'PRIVATE_KEY'];

function validateEnvKey(key: string): void {
  const upper = key.toUpperCase();
  for (const prefix of SENSITIVE_ENV_PREFIXES) {
    if (upper.startsWith(prefix) || upper.includes(prefix)) {
      throw new Error(`Access to sensitive environment variable "${key}" is restricted`);
    }
  }
}

/**
 * Create enhanced FluxDesktop utilities for a browser instance
 */
export function createDesktopUtils(browser: FluxDesktopWindow) {

  /**
   * Take a screenshot of the current page
   */
  async function screenshot(options: ScreenshotOptions = {}): Promise<string> {
    const {
      format = 'png',
      quality = 90,
      fullPage = false,
      clip,
      path
    } = options;

    // Get viewport dimensions if fullPage is true
    if (fullPage) {
      const { result } = await browser.cdp.send('Runtime.evaluate', {
        expression: `({
          width: Math.max(document.documentElement.scrollWidth, document.body.scrollWidth),
          height: Math.max(document.documentElement.scrollHeight, document.body.scrollHeight)
        })`
      });

      if (result.value) {
        const viewport = result.value;
        await browser.cdp.send('Emulation.setDeviceMetricsOverride', {
          width: viewport.width,
          height: viewport.height,
          deviceScaleFactor: 1,
          mobile: false
        });
      }
    }

    const screenshotParams: any = {
      format,
      ...(format !== 'png' && { quality }),
      ...(clip && { clip })
    };

    const { data } = await browser.cdp.send('Page.captureScreenshot', screenshotParams);

    // Reset viewport if it was changed
    if (fullPage) {
      await browser.cdp.send('Emulation.clearDeviceMetricsOverride');
    }

    // Save to file if path is provided
    if (path) {
      const buffer = Buffer.from(data, 'base64');
      await Bun.write(path, buffer);
      return path;
    }

    return data; // Return base64 string
  }

  /**
   * Minimize the window
   */
  async function minimize(): Promise<void> {
    await browser.window.eval(() => {
      if ((window as any).electronAPI?.minimize) {
        (window as any).electronAPI.minimize();
      }
    });
  }

  /**
   * Maximize the window
   */
  async function maximize(): Promise<void> {
    await browser.window.eval(() => {
      if ((window as any).electronAPI?.maximize) {
        (window as any).electronAPI.maximize();
      }
    });
  }

  /**
   * Toggle fullscreen mode
   */
  async function toggleFullscreen(): Promise<void> {
    await browser.window.eval(() => {
      if (document.fullscreenElement) {
        document.exitFullscreen();
      } else {
        document.documentElement.requestFullscreen();
      }
    });
  }

  /**
   * Set zoom level (1.0 = 100%)
   */
  async function setZoom(level: number): Promise<void> {
    await browser.cdp.send('Emulation.setPageScaleFactor', {
      pageScaleFactor: level
    });
  }

  /**
   * Get current zoom level
   */
  async function getZoom(): Promise<number> {
    const { result } = await browser.window.eval(() => window.devicePixelRatio);
    return result?.value || 1.0;
  }

  /**
   * Show system notification
   */
  async function showNotification(options: NotificationOptions): Promise<void> {
    const optionsJson = JSON.stringify(options);
    await browser.window.eval(`
      (function(opts) {
        if ('Notification' in window && Notification.permission === 'granted') {
          new Notification(opts.title, {
            body: opts.body,
            icon: opts.icon,
            tag: opts.tag,
            requireInteraction: opts.requireInteraction,
            silent: opts.silent
          });
        } else if ('Notification' in window) {
          Notification.requestPermission().then(permission => {
            if (permission === 'granted') {
              new Notification(opts.title, {
                body: opts.body,
                icon: opts.icon,
                tag: opts.tag,
                requireInteraction: opts.requireInteraction,
                silent: opts.silent
              });
            }
          });
        }
      })(${optionsJson})
    `);
  }

  /**
   * Open DevTools for the current target
   */
  async function openDevTools(): Promise<void> {
    try {
      // Use the Inspector domain to open DevTools
      await browser.cdp.send('Inspector.enable');
    } catch {
      // Fallback: some browsers don't support Inspector domain directly
      // Try using a keyboard shortcut simulation via CDP
      await browser.cdp.send('Input.dispatchKeyEvent', {
        type: 'keyDown',
        key: 'F12',
        code: 'F12',
        windowsVirtualKeyCode: 123,
        nativeVirtualKeyCode: 123
      });
    }
  }

  /**
   * Close DevTools for the current target
   */
  async function closeDevTools(): Promise<void> {
    try {
      await browser.cdp.send('Inspector.disable');
    } catch {
      await browser.cdp.send('Input.dispatchKeyEvent', {
        type: 'keyDown',
        key: 'F12',
        code: 'F12',
        windowsVirtualKeyCode: 123,
        nativeVirtualKeyCode: 123
      });
    }
  }

  /**
   * Execute JavaScript in the browser context
   */
  async function executeScript(script: string | Function): Promise<any> {
    const result = await browser.window.eval(script);
    return result?.result?.value;
  }

  /**
   * Inject CSS into the page
   */
  async function injectCSS(css: string): Promise<void> {
    await browser.window.eval(`
      const style = document.createElement('style');
      style.textContent = ${JSON.stringify(css)};
      document.head.appendChild(style);
    `);
  }

  /**
   * Navigate to URL. Only http:, https:, and file: protocols are allowed.
   */
  async function navigate(url: string): Promise<void> {
    validateUrl(url);
    await browser.cdp.send('Page.navigate', { url });
  }

  /**
   * Go back in history
   */
  async function goBack(): Promise<void> {
    const { result } = await browser.window.eval(() => {
      window.history.back();
      return true;
    });
    return result?.value;
  }

  /**
   * Go forward in history
   */
  async function goForward(): Promise<void> {
    const { result } = await browser.window.eval(() => {
      window.history.forward();
      return true;
    });
    return result?.value;
  }

  /**
   * Reload the page
   */
  async function reload(ignoreCache: boolean = false): Promise<void> {
    await browser.cdp.send('Page.reload', { ignoreCache });
  }

  /**
   * Get current URL
   */
  async function getCurrentURL(): Promise<string> {
    const { result } = await browser.window.eval(() => window.location.href);
    return result?.value || '';
  }

  /**
   * Set window title
   */
  async function setTitle(title: string): Promise<void> {
    await browser.window.eval(`document.title = ${JSON.stringify(title)};`);
  }

  /**
   * Get page title
   */
  async function getTitle(): Promise<string> {
    const { result } = await browser.window.eval(() => document.title);
    return result?.value || '';
  }

  /**
   * Print page
   */
  async function print(): Promise<void> {
    await browser.window.eval(() => {
      window.print();
    });
  }

  /**
   * Get page metrics (performance)
   */
  async function getMetrics(): Promise<any> {
    const metrics = await browser.cdp.send('Performance.getMetrics');
    return metrics;
  }

  /**
   * Monitor console messages via CDP Runtime.consoleAPICalled
   * Returns an unsubscribe function to stop monitoring
   */
  function onConsoleMessage(callback: (message: ConsoleMessage) => void): CDPEventSubscription {
    let active = true;

    const handler = (msg: { method: string; params: Record<string, any> }) => {
      if (!active) return;
      if (msg.method === 'Runtime.consoleAPICalled') {
        callback({
          type: msg.params.type,
          args: msg.params.args,
          timestamp: msg.params.timestamp
        });
      }
    };

    // Enable Runtime domain and register event listener
    browser.cdp.send('Runtime.enable').then(() => {
      if (browser.cdp.onEvent) {
        browser.cdp.onEvent(handler);
      }
    });

    return {
      unsubscribe: () => {
        active = false;
      }
    };
  }

  /**
   * Monitor network requests via CDP Network.requestWillBeSent
   * Returns an unsubscribe function to stop monitoring
   */
  function onNetworkRequest(callback: (request: NetworkRequest) => void): CDPEventSubscription {
    let active = true;

    const handler = (msg: { method: string; params: Record<string, any> }) => {
      if (!active) return;
      if (msg.method === 'Network.requestWillBeSent') {
        const req = msg.params.request;
        callback({
          requestId: msg.params.requestId,
          url: req.url,
          method: req.method,
          headers: req.headers,
          timestamp: msg.params.timestamp
        });
      }
    };

    browser.cdp.send('Network.enable').then(() => {
      if (browser.cdp.onEvent) {
        browser.cdp.onEvent(handler);
      }
    });

    return {
      unsubscribe: () => {
        active = false;
      }
    };
  }

  /**
   * Get current window bounds
   */
  async function getWindowBounds(): Promise<{ x: number; y: number; width: number; height: number }> {
    const { result } = await browser.window.eval(() => ({
      x: window.screenX,
      y: window.screenY,
      width: window.outerWidth,
      height: window.outerHeight
    }));
    return result?.value || { x: 0, y: 0, width: 800, height: 600 };
  }

  /**
   * Check if window is focused
   */
  async function isFocused(): Promise<boolean> {
    const { result } = await browser.window.eval(() => document.hasFocus());
    return result?.value || false;
  }

  /**
   * Focus the window
   */
  async function focus(): Promise<void> {
    await browser.window.eval(() => {
      window.focus();
    });
  }

  /**
   * Close the browser window and optionally shutdown the server
   */
  async function closeWindow(shutdownServer: boolean = false): Promise<void> {
    if (shutdownServer) {
      // First show notification that server is shutting down
      await showNotification({
        title: 'FluxStack Desktop',
        body: 'Server shutting down...',
        silent: true
      });

      // Give a moment for notification to show
      setTimeout(() => {
        browser.close();
        // Shutdown server
        setTimeout(() => {
          process.exit(0);
        }, 500);
      }, 1000);
    } else {
      browser.close();
    }
  }

  /**
   * Quit application completely (close window and shutdown server)
   */
  async function quitApplication(): Promise<void> {
    await closeWindow(true);
  }

  /**
   * Save data to file using Bun's native API.
   * Path traversal (e.g. "../../etc/passwd") is rejected.
   */
  async function saveFile(path: string, data: string | Buffer | ArrayBuffer): Promise<number> {
    validateFilePath(path);
    return await Bun.write(path, data);
  }

  /**
   * Read text file using Bun's native API.
   * Path traversal (e.g. "../../etc/passwd") is rejected.
   */
  async function readTextFile(path: string): Promise<string> {
    validateFilePath(path);
    return await Bun.file(path).text();
  }

  /**
   * Read JSON file using Bun's native API.
   * Path traversal (e.g. "../../etc/passwd") is rejected.
   */
  async function readJSONFile(path: string): Promise<unknown> {
    validateFilePath(path);
    return await Bun.file(path).json();
  }

  /**
   * Check if file exists using Bun's native API.
   * Path traversal (e.g. "../../etc/passwd") is rejected.
   */
  async function fileExists(path: string): Promise<boolean> {
    validateFilePath(path);
    return await Bun.file(path).exists();
  }

  /**
   * Get file size using Bun's native API.
   * Path traversal (e.g. "../../etc/passwd") is rejected.
   */
  async function getFileSize(path: string): Promise<number> {
    validateFilePath(path);
    return Bun.file(path).size;
  }

  /**
   * Get environment variable.
   * Sensitive environment variables (AWS, tokens, secrets) are blocked.
   */
  function getEnv(key: string): string | undefined {
    validateEnvKey(key);
    return Bun.env[key];
  }

  /**
   * Get Bun version
   */
  function getBunVersion(): string {
    return Bun.version;
  }

  /**
   * Run shell command using Bun's spawn API.
   * Only allows commands from a predefined allowlist for security.
   */
  async function runCommand(command: string, args: string[] = []): Promise<{
    stdout: string;
    stderr: string;
    exitCode: number;
  }> {
    // Security: allowlist of safe commands
    const ALLOWED_COMMANDS = new Set([
      'ls', 'dir', 'echo', 'cat', 'head', 'tail', 'wc',
      'date', 'whoami', 'hostname', 'uname', 'pwd',
      'node', 'bun', 'npm', 'npx', 'git'
    ]);

    const baseCommand = command.split('/').pop() || command;
    if (!ALLOWED_COMMANDS.has(baseCommand)) {
      return {
        stdout: '',
        stderr: `Command "${baseCommand}" is not in the allowed commands list`,
        exitCode: 1
      };
    }

    try {
      const { spawn } = await import('node:child_process');

      return new Promise((resolve) => {
        const proc = spawn(command, args, {
          stdio: ['ignore', 'pipe', 'pipe']
        });

        let stdout = '';
        let stderr = '';

        proc.stdout.on('data', (data: Buffer) => {
          stdout += data.toString();
        });

        proc.stderr.on('data', (data: Buffer) => {
          stderr += data.toString();
        });

        proc.on('close', (code: number | null) => {
          resolve({
            stdout,
            stderr,
            exitCode: code ?? 1
          });
        });

        proc.on('error', (error: Error) => {
          resolve({
            stdout: '',
            stderr: error.message,
            exitCode: 1
          });
        });
      });
    } catch (error) {
      return {
        stdout: '',
        stderr: String(error),
        exitCode: 1
      };
    }
  }

  /**
   * Show native file picker dialog
   */
  async function showOpenDialog(options: FileDialogOptions = {}): Promise<string[] | null> {
    // This would integrate with system file dialogs
    // For now, use HTML5 file input
    const optionsJson = JSON.stringify(options);
    const { result } = await browser.window.eval(`
      (function(opts) {
        return new Promise((resolve) => {
          const input = document.createElement('input');
          input.type = 'file';
          input.style.display = 'none';

          if (opts.properties?.includes('multiSelections')) {
            input.multiple = true;
          }

          if (opts.properties?.includes('openDirectory')) {
            input.webkitdirectory = true;
          }

          if (opts.filters && opts.filters.length > 0) {
            const accept = opts.filters.map(filter =>
              filter.extensions.map(ext => "." + ext).join(',')
            ).join(',');
            input.accept = accept;
          }

          input.onchange = (e) => {
            const files = Array.from(e.target.files || []).map((file) => file.name);
            resolve(files.length > 0 ? files : null);
            document.body.removeChild(input);
          };

          input.oncancel = () => {
            resolve(null);
            document.body.removeChild(input);
          };

          document.body.appendChild(input);
          input.click();
        });
      })(${optionsJson})
    `);

    return result?.value || null;
  }

  /**
   * Show native save dialog
   */
  async function showSaveDialog(options: FileDialogOptions = {}): Promise<string | null> {
    // This would integrate with system save dialogs
    // For now, trigger download
    const optionsJson = JSON.stringify(options);
    const { result } = await browser.window.eval(`
      (function(opts) {
        const filename = opts.defaultPath || 'download.txt';
        return filename;
      })(${optionsJson})
    `);

    return result?.value || null;
  }

  /**
   * Copy text to clipboard
   */
  async function copyToClipboard(text: string): Promise<void> {
    await browser.window.eval(`
      (function(textToCopy) {
        if (navigator.clipboard && window.isSecureContext) {
          return navigator.clipboard.writeText(textToCopy);
        } else {
          // Fallback for older browsers
          const textArea = document.createElement('textarea');
          textArea.value = textToCopy;
          textArea.style.position = 'fixed';
          textArea.style.left = '-999999px';
          textArea.style.top = '-999999px';
          document.body.appendChild(textArea);
          textArea.focus();
          textArea.select();
          document.execCommand('copy');
          textArea.remove();
        }
      })(${JSON.stringify(text)})
    `);
  }

  /**
   * Read text from clipboard
   */
  async function readFromClipboard(): Promise<string> {
    const { result } = await browser.window.eval(async () => {
      if (navigator.clipboard && window.isSecureContext) {
        return await navigator.clipboard.readText();
      }
      return '';
    });

    return result?.value || '';
  }

  /**
   * Take full page PDF
   */
  async function exportToPDF(options: { path?: string; format?: 'A4' | 'Letter'; landscape?: boolean } = {}): Promise<string> {
    const {
      format = 'A4',
      landscape = false,
      path
    } = options;

    const { data } = await browser.cdp.send('Page.printToPDF', {
      paperWidth: format === 'A4' ? 8.27 : 8.5,
      paperHeight: format === 'A4' ? 11.7 : 11,
      landscape,
      printBackground: true,
      preferCSSPageSize: true
    });

    if (path) {
      const buffer = Buffer.from(data, 'base64');
      await Bun.write(path, buffer);
      return path;
    }

    return data;
  }

  return {
    // Window management
    minimize,
    maximize,
    toggleFullscreen,
    focus,
    getWindowBounds,
    isFocused,
    closeWindow,
    quitApplication,

    // Navigation
    navigate,
    goBack,
    goForward,
    reload,
    getCurrentURL,

    // Page manipulation
    setTitle,
    getTitle,
    executeScript,
    injectCSS,
    screenshot,
    print,
    exportToPDF,

    // Zoom and display
    setZoom,
    getZoom,

    // System integration
    showNotification,
    copyToClipboard,
    readFromClipboard,

    // File system (Bun native APIs)
    saveFile,
    readTextFile,
    readJSONFile,
    fileExists,
    getFileSize,

    // File dialogs
    showOpenDialog,
    showSaveDialog,

    // DevTools
    openDevTools,
    closeDevTools,

    // Performance
    getMetrics,

    // Events
    onConsoleMessage,
    onNetworkRequest,

    // System utilities
    getEnv,
    getBunVersion,
    runCommand,

    // Direct access to underlying APIs
    browser,
    cdp: browser.cdp,
    window: browser.window,
    ipc: browser.ipc
  };
}

export type DesktopUtils = ReturnType<typeof createDesktopUtils>;