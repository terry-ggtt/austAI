import * as SecureStore from 'expo-secure-store';
import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import type { ImageSourcePropType } from 'react-native';
import { PERSONA_CATALOG, type PersonaId, type PersonaMeta } from './personaCatalog';

export type { PersonaId };
export type Persona = PersonaMeta & { source: ImageSourcePropType };

const STORAGE_KEY = 'aust_ai_persona_v1';

const SOURCES: Record<PersonaId, ImageSourcePropType> = {
  moe: require('../assets/personas/moe.png'),
  cartoon: require('../assets/personas/cartoon.png'),
  luxury: require('../assets/personas/luxury.png'),
  senior_boy: require('../assets/personas/male.png'),
  senior_girl: require('../assets/personas/female.png'),
  robot: require('../assets/personas/robot.png'),
};

export const PERSONAS: readonly Persona[] = PERSONA_CATALOG.map(meta => ({
  ...meta,
  source: SOURCES[meta.id],
}));

export function getPersona(id?: string | null): Persona {
  return PERSONAS.find(item => item.id === id) ?? PERSONAS[0];
}

type PersonaContextValue = {
  persona: Persona;
  personaId: PersonaId;
  pickerVisible: boolean;
  selectPersona: (id: PersonaId) => void;
  openPicker: () => void;
  closePicker: () => void;
};

const PersonaContext = createContext<PersonaContextValue>({
  persona: PERSONAS[0],
  personaId: 'moe',
  pickerVisible: false,
  selectPersona: () => {},
  openPicker: () => {},
  closePicker: () => {},
});

/** Provides the user's selected AI companion persona across all tabs and persists it locally. */
export function PersonaProvider({ children }: { children: ReactNode }) {
  const [personaId, setPersonaId] = useState<PersonaId>('moe');
  const [pickerVisible, setPickerVisible] = useState(false);

  useEffect(() => {
    let alive = true;
    void SecureStore.getItemAsync(STORAGE_KEY).then(saved => {
      if (alive && saved && PERSONAS.some(item => item.id === saved)) {
        setPersonaId(saved as PersonaId);
      }
    }).catch(() => {});
    return () => { alive = false; };
  }, []);

  function selectPersona(next: PersonaId) {
    setPersonaId(next);
    void SecureStore.setItemAsync(STORAGE_KEY, next).catch(() => {});
  }

  return (
    <PersonaContext.Provider value={{
      persona: getPersona(personaId),
      personaId,
      pickerVisible,
      selectPersona,
      openPicker: () => setPickerVisible(true),
      closePicker: () => setPickerVisible(false),
    }}>
      {children}
    </PersonaContext.Provider>
  );
}

export function usePersona() {
  return useContext(PersonaContext);
}
