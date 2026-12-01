import { Text } from '@/components/ui/Text';
import { Button } from '@/components/ui/Button';
import { COLORS, alpha } from '@/lib/designTokens';
import React from 'react';
import {
  View,
  ScrollView,
  Image,
  TouchableOpacity,
  StyleSheet,
  Platform,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useRouter } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { Ionicons } from '@expo/vector-icons';
import { useAuthStore } from '@/features/auth/useAuthStore';

export default function WelcomeScreen() {
  const router       = useRouter();
  const insets       = useSafeAreaInsets();
  const markLaunched = useAuthStore((s) => s.markLaunched);
  React.useEffect(() => { markLaunched(); }, []);
  return (
    <ScrollView
      style={styles.root}
      contentContainerStyle={styles.scrollContent}
      showsVerticalScrollIndicator={false}
    >
      <StatusBar style="light" />

      {/* ── Hero: llega hasta el borde superior (sin franja clara bajo la barra de estado) ── */}
      <View style={[styles.hero, { paddingTop: insets.top + 16 }]}>
        <Image
          source={require('../../assets/logo-mark.png')}
          accessibilityLabel="Logo de Zaturno"
          style={styles.logo}
        />
        <View style={{ alignItems: 'center' }}>
          <Text style={styles.appName}>Zaturno</Text>
          <Text style={styles.appSub}>Turnos y pagos, en un solo lugar</Text>
        </View>
      </View>

      {/* ── Contenido ── */}
      <View style={[styles.content, { paddingBottom: Math.max(insets.bottom, 16) + 8 }]}>
        <View>
          <Text style={styles.question}>¿Qué necesitas hoy?</Text>

          <View style={styles.cards}>
            <OptionCard
              icon="person"
              title="Me invitó una empresa"
              description="Activa tu cuenta con tu cédula"
              onPress={() => router.push('/(auth)/activar')}
              highlight
            />
            {/* Apple guideline 3.1.1: registro de empresas/organizaciones no se
                expone en iOS (se sigue ofreciendo en Android y en la web). */}
            {Platform.OS !== 'ios' && (
              <OptionCard
                icon="briefcase"
                title="Gestiono una empresa"
                description="Organiza tu equipo, turnos y pagos"
                onPress={() => router.push('/(auth)/registro-empresa')}
              />
            )}
            <OptionCard
              icon="calendar"
              title="Busco turnos de trabajo"
              description="Crea tu perfil y postúlate a oportunidades"
              onPress={() => router.push('/(auth)/registro')}
            />
          </View>
        </View>

        {/* Quien ya tiene cuenta (el caso más frecuente) tiene su botón a mano del pulgar */}
        <View style={styles.footer}>
          <Text style={styles.footerText}>¿Ya tienes cuenta?</Text>
          <Button label="Iniciar sesión" fullWidth onPress={() => router.push('/(auth)/login')} />
        </View>
      </View>
    </ScrollView>
  );
}

function OptionCard({
  icon,
  title,
  description,
  onPress,
  highlight,
}: {
  icon: React.ComponentProps<typeof Ionicons>['name'];
  title: string;
  description: string;
  onPress: () => void;
  /** La opción más probable para un trabajador: tinte de marca, sin competir con el botón de abajo. */
  highlight?: boolean;
}) {
  return (
    <TouchableOpacity
      onPress={onPress}
      activeOpacity={0.82}
      accessibilityRole="button"
      accessibilityLabel={`${title}. ${description}`}
      style={[styles.card, highlight ? styles.cardHighlight : styles.cardPlain]}
    >
      <View style={[styles.iconWrap, highlight ? styles.iconWrapHighlight : styles.iconWrapPlain]}>
        <Ionicons name={icon} size={24} color={highlight ? COLORS.white : COLORS.primary} />
      </View>
      <View style={styles.cardText}>
        <Text style={styles.cardTitle}>{title}</Text>
        <Text style={styles.cardDesc}>{description}</Text>
      </View>
      <Ionicons name="chevron-forward" size={20} color={highlight ? COLORS.primary : COLORS.borderStrong} />
    </TouchableOpacity>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: COLORS.background },
  scrollContent: { flexGrow: 1 },

  hero: {
    minHeight: 210,
    alignItems: 'center',
    justifyContent: 'flex-end',
    paddingBottom: 32,
    borderBottomLeftRadius: 28,
    borderBottomRightRadius: 28,
    overflow: 'hidden',
    backgroundColor: COLORS.primary600,
  },
  logo: { width: 84, height: 84, marginBottom: 4 },
  appName: {
    fontSize: 24,
    fontWeight: '700',
    color: COLORS.white,
    letterSpacing: -0.5,
  },
  appSub: {
    fontSize: 16,
    fontWeight: '500',
    color: COLORS.white,
    textAlign: 'center',
    marginTop: 2,
  },

  content: {
    flex: 1,
    paddingHorizontal: 20,
    paddingTop: 26,
    justifyContent: 'space-between',
  },
  question: {
    fontSize: 20,
    fontWeight: '700',
    color: COLORS.foreground,
    textAlign: 'center',
    marginBottom: 16,
  },
  cards: { gap: 12 },

  card: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
    paddingVertical: 14,
    paddingHorizontal: 16,
    minHeight: 92,
    borderRadius: 20,
    borderWidth: 1.5,
  },
  cardHighlight: {
    backgroundColor: COLORS.primaryLight,
    borderColor: alpha(COLORS.primary, 0.45),
  },
  cardPlain: {
    backgroundColor: COLORS.card,
    borderColor: COLORS.border,
    shadowColor: COLORS.shadow,
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.05,
    shadowRadius: 8,
    elevation: 2,
  },
  iconWrap: {
    width: 48,
    height: 48,
    borderRadius: 24,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  iconWrapHighlight: { backgroundColor: COLORS.primary },
  iconWrapPlain: { backgroundColor: COLORS.primaryLight },
  cardText: { flex: 1 },
  cardTitle: { fontSize: 16, fontWeight: '700', color: COLORS.foreground },
  cardDesc: { fontSize: 13, marginTop: 2, lineHeight: 18, color: COLORS.slate600 },

  footer: { gap: 10, paddingTop: 16 },
  footerText: { fontSize: 14, color: COLORS.mutedForeground, textAlign: 'center' },
});

