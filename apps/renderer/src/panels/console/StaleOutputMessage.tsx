import { primaryShortcut } from '../../platform-ui';

export function StaleOutputMessage(): React.JSX.Element {
  return (
    <div role="status" style={{ color: 'var(--warn)', padding: '4px 8px', font: '12px/1.5 var(--font-ui)' }}>
      Code changed. Run again ({primaryShortcut('Enter')}) to refresh results.
    </div>
  );
}
