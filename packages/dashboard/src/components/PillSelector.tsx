import styles from '../styles/components/pill-selector.module.css';

interface PillSelectorProps {
  options: string[];
  selected: string;
  onChange: (value: string) => void;
}

export default function PillSelector({ options, selected, onChange }: PillSelectorProps) {
  return (
    <div className={styles.container}>
      {options.map((option) => (
        <button
          key={option}
          type="button"
          className={`${styles.pill} ${selected === option ? styles.selected : ''}`}
          onClick={() => onChange(option)}
        >
          {option}
        </button>
      ))}
    </div>
  );
}
