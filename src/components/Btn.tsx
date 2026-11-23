import { StyleSheet, Text, TouchableOpacity } from 'react-native';

type Props = {
  label: string;
  onPress: () => void;
  disabled?: boolean;
  secondary?: boolean;
  big?: boolean;
  danger?: boolean;
};

export function Btn({ label, onPress, disabled, secondary, big, danger }: Props) {
  return (
    <TouchableOpacity
      onPress={onPress}
      disabled={disabled}
      style={[s.btn, secondary && s.secondary, big && s.big, danger && s.danger, disabled && { opacity: 0.5 }]}>
      <Text style={[s.text, secondary && { color: '#1a56db' }]}>{label}</Text>
    </TouchableOpacity>
  );
}

const s = StyleSheet.create({
  btn: { backgroundColor: '#1a56db', borderRadius: 10, padding: 16, alignItems: 'center', marginBottom: 12 },
  big: { paddingVertical: 26 },
  secondary: { backgroundColor: '#fff', borderWidth: 1, borderColor: '#1a56db' },
  danger: { backgroundColor: '#c81e1e' },
  text: { color: '#fff', fontSize: 18, fontWeight: '600' },
});
