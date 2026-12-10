import type { Preview } from '@storybook/react-vite';
import { setupWorker } from 'msw/browser';
import { mswLoader } from 'msw-storybook-addon/csf3';
import { MemoryRouter } from 'react-router';
import { initTheme } from '../src/lib/theme';
import { mediaHandlers } from '../src/stories/fixtures';
import '../src/style.css';

initTheme();

const preview: Preview = {
  tags: ['autodocs'],
  loaders: [
    mswLoader(async () => {
      const worker = setupWorker();
      await worker.start({
        quiet: true,
        onUnhandledFrame: 'bypass',
      });
      return worker;
    }),
  ],
  parameters: {
    layout: 'fullscreen',
    msw: { handlers: mediaHandlers },
    // Report existing accessibility findings in the panel without blocking interaction tests.
    a11y: { test: 'todo' },
    viewport: {
      options: {
        desktop: { name: 'PC', styles: { width: '1440px', height: '1000px' } },
        mobile: {
          name: 'モバイル',
          styles: { width: '390px', height: '844px' },
        },
        narrow: { name: '最小幅', styles: { width: '320px', height: '740px' } },
      },
    },
  },
  decorators: [
    (Story) => (
      <MemoryRouter useTransitions={false}>
        <div className="shell">
          <main>
            <Story />
          </main>
        </div>
      </MemoryRouter>
    ),
  ],
};

export default preview;
