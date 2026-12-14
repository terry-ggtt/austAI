import { StyleSheet, Text, View } from 'react-native';
import { chatBlocks, chatInline } from './chatMarkup';
import { openLink } from './DetailScreen';
import { externalUrl } from './network';
import { colors } from './ui';

/** Renders readable, selectable chat prose without WebViews or arbitrary links. */
export function ChatMarkdown({ value, official }: { value: string; official: ReadonlySet<string> }) {
  const allowed = new Set([...official].filter(url => externalUrl(url, true)));
  return <View style={s.root}>
    {chatBlocks(value).map((block, index) => {
      if (block.kind === 'code') return <View key={index} style={s.codeBlock}>
        <Text selectable style={[s.text, s.code]}>{block.text}</Text>
      </View>;
      const prose = <Text selectable style={[s.text, block.kind === 'heading' && s.bold, block.kind === 'list' && s.listText]}>
        {chatInline(block.text, allowed).map((part, index) => {
          const url = part.url;
          return <Text key={index} accessibilityRole={url ? 'link' : undefined}
            style={part.kind === 'bold' ? s.bold : part.kind === 'code' ? s.code : url ? s.link : undefined}
            onPress={url ? () => { void openLink(url, true); } : undefined}>{part.text}</Text>;
        })}
      </Text>;
      return block.kind === 'list'
        ? <View key={index} style={s.row}><Text style={s.marker}>{block.marker}</Text>{prose}</View>
        : <View key={index}>{prose}</View>;
    })}
  </View>;
}

const s = StyleSheet.create({
  root: { gap: 8 },
  text: { color: colors.ink, fontSize: 17, lineHeight: 27, flexShrink: 1 },
  bold: { fontWeight: '800' },
  link: { color: colors.forest, textDecorationLine: 'underline' },
  code: { fontFamily: 'monospace' },
  codeBlock: { padding: 8, backgroundColor: colors.paper, borderRadius: 8 },
  row: { flexDirection: 'row', gap: 7 },
  marker: { color: colors.forest, minWidth: 17, fontSize: 17, lineHeight: 27 },
  listText: { flex: 1 },
});
