import styles from '../styles/components/toggle-switch.module.css';

interface ToggleSwitchProps {
  checked: boolean;
  onChange: (checked: boolean) => void;
  label?: string;
  subLabel?: string;
  disabled?: boolean;
}

export default function ToggleSwitch({ checked, onChange, label, subLabel, disabled }: ToggleSwitchProps) {
  return (
    <div className={`${styles.wrapper} ${disabled ? styles.disabled : ''}`}>
      {label && (
        <div className={styles.labelGroup}>
          <span className={styles.label}>{label}</span>
          {subLabel && <span className={styles.subLabel}>{subLabel}</span>}
        </div>
      )}
      <button 
        type="button"
        role="switch"
        aria-checked={checked}
        aria-label={label}
        className={`${styles.toggle} ${checked ? styles.on : styles.off}`}
        onClick={() => !disabled && onChange(!checked)}
        disabled={disabled}
      >
        <span className={styles.knob}></span>
      </button>
    </div>
  );
}
