import type { Draft } from '../lib/draft';
import { useLang } from '../lib/lang';

interface Part {
  title: string;
  /** Steps are numbered, tips are not. **Words** in bold are what the button on the page says. */
  steps?: string[];
  tips?: string[];
}

function playerParts(ja: boolean, draft?: Draft): Part[] {
  const single = draft && draft.doubleAfter < draft.rounds ? draft.doubleAfter : null;
  if (ja) {
    return [
      {
        title: 'ピックのしかた',
        steps: [
          'Benから届いた自分専用のリンクを、使うスマホで一度開きます。次からは、このページを開くだけでOKです。',
          '自分の番になると、ページ全体が青くなります。',
          'カードをタップすると大きく表示されます。',
          '**このカードをピック**を押せば決定です。',
          '**知らせる**を押して、次の人にメッセージを送ります。',
        ],
        tips: [
          '自動の通知はありません。ときどきページを開いて確認してください。',
          '自分専用のリンクは、ほかの人に送らないでください。そのリンクがあれば、だれでもあなたの代わりにピックできます。',
        ],
      },
      {
        title: '順番',
        tips: [
          '順番は折り返します。4人なら 1→2→3→4→4→3→2→1→1→2… です。端の人は2回続けてピックします。',
          single === null
            ? '途中から、1回の番で2枚ずつピックするドラフトもあります。何枚ピックするかは、いつも画面の上に出ます。'
            : `1人${single}枚ピックしたあとは、1回の番で2枚ずつになります（端の人は続けて4枚）。`,
        ],
      },
      {
        title: '予約（番が来る前に決めておく）',
        steps: [
          '自分の番ではないときに、ほしいカードを開きます。',
          '**予約する**を押します。何枚でも予約できます。',
          '自分の番が来ると、まだ残っている一番上のカードが自動でピックされます。スマホを閉じていても大丈夫です。',
        ],
        tips: [
          '順番の入れかえや取り消しは**予約**タブでできます。',
          '予約は1枚ピックしても続きます。次の番にピックしたくないカードは外しておいてください。',
          'ほかの人には見えません。予約したカードを先に取られたら、お知らせが出ます。',
        ],
      },
      {
        title: 'カードを探す・見る',
        tips: [
          '検索と**絞り込み**で、名前・色・タイプから探せます。画像の大きさも**絞り込み**で変えられます。',
          '**全員のピック**でみんなの、**自分**で自分のカードを見られます。画像とリストを切りかえられます。',
          'ドラフトが終わったら、**自分**の**リストをコピー**でデッキ作りに使えます。',
        ],
      },
      {
        title: '困ったとき',
        tips: [
          'まちがえてピックした：すぐBenに伝えてください。元に戻せます。',
          '番をとばされた：とばされた分は、あとからいつでもピックできます。',
          'ピックのボタンが出ない：自分専用のリンクを、いま使っているブラウザでもう一度開いてください。',
        ],
      },
    ];
  }
  return [
    {
      title: 'How to pick',
      steps: [
        'Open the private link Ben sent you, once, on the phone you will use. After that, just open this page.',
        "When it's your turn, the whole page turns blue.",
        'Tap a card to see it large.',
        'Tap **Pick this card**. That settles it.',
        'Tap **Tell them** to message the next player.',
      ],
      tips: [
        "There are no automatic notifications, so look at the page now and then.",
        "Don't pass your private link on. Anyone who has it can pick for you.",
      ],
    },
    {
      title: 'Whose turn',
      tips: [
        'The order turns back at each end. With four players: 1→2→3→4→4→3→2→1→1→2… The players at the ends pick twice in a row.',
        single === null
          ? 'In some drafts you take two cards a turn later on. The top of the page always says how many you pick.'
          : `After ${single} picks each, everyone takes two cards a turn (four in a row at the ends).`,
      ],
    },
    {
      title: 'The queue: decide before your turn',
      steps: [
        "When it isn't your turn, open a card you want.",
        'Tap **Add to queue**. You can queue as many as you like.',
        'When your turn comes, the top card still there is picked for you, even with your phone off.',
      ],
      tips: [
        'Change the order or remove cards in the **Queue** tab.',
        "The queue keeps going after one pick. Take out any card you wouldn't want on your next turn.",
        'Nobody else can see it. If someone takes a card you queued, you get a note.',
      ],
    },
    {
      title: 'Finding and looking at cards',
      tips: [
        'Search, or use **Filter** for colours and types. **Filter** also changes the size of the images.',
        "**All picks** shows everyone's cards and **Mine** shows yours, as images or as a list.",
        'When the draft is over, **Copy the list** under **Mine** helps you build your deck.',
      ],
    },
    {
      title: 'If something goes wrong',
      tips: [
        'Picked the wrong card? Tell Ben right away. He can take it back.',
        'Skipped? You can still make that pick at any time.',
        'No Pick button? Open your private link again in the browser you are using now.',
      ],
    },
  ];
}

function ownerParts(ja: boolean): Part[] {
  if (ja) {
    return [
      {
        title: 'オーナー：始めかた',
        steps: [
          'ドラフト一覧の**新しいドラフト**に、CubeCobraのリンクとプレイヤーの名前を入れます。',
          '**ドラフトを作る**を押します。',
          '**オーナー用**で名前を1人ずつ押し、出てきたリンクをその人だけに送ります。',
        ],
        tips: ['リンクは**リンクを表示**でいつでも出せます。自分も参加するときは、自分のリンクも開いてください。'],
      },
      {
        title: 'オーナー：困ったとき',
        tips: [
          '返事がない人は**○○さんをとばす**で先に進めます。1回で1枚分です。その人はあとからピックできます。',
          'まちがったピックは**1つ戻す**で取り消せます。何回でも押せます。',
          'もっと前に戻すときは**途中のピックまで戻す**で、残す最後のピックを選びます。直後なら**1つ戻す**で元に戻せます。',
          '**ドラフトを削除**は元に戻せません。',
        ],
      },
    ];
  }
  return [
    {
      title: 'Owner: starting a draft',
      steps: [
        'In **New draft** on the list of drafts, enter a CubeCobra link and the players’ names.',
        'Tap **Make the draft**.',
        'In **Owner tools**, tap each name and send that link to that person only.',
      ],
      tips: ['**Show the links** brings the links back at any time. If you are playing too, open your own link as well.'],
    },
    {
      title: 'Owner: if something goes wrong',
      tips: [
        'Someone not answering? **Skip** moves on, one pick at a time. They can still make the pick later.',
        '**Undo last** takes back the latest pick. You can use it again and again.',
        'To go further back, choose the last pick to keep under **Go back to an earlier pick**. Right after that, **Undo last** reverses it.',
        "**Delete the draft** can't be undone.",
      ],
    },
  ];
}

const rich = (text: string) => text.split('**').map((piece, i) => (i % 2 ? <strong key={i}>{piece}</strong> : piece));

/** Instructions for players and, in owner mode, for Ben. */
export default function DraftHowTo({ draft, owner }: { draft?: Draft; owner: boolean }) {
  const ja = useLang() === 'ja';
  return (
    <div className="howto-body">
      {[...playerParts(ja, draft), ...(owner ? ownerParts(ja) : [])].map((part) => (
        <section key={part.title}>
          <h3>{part.title}</h3>
          {part.steps && <ol>{part.steps.map((step) => <li key={step}>{rich(step)}</li>)}</ol>}
          {part.tips && <ul>{part.tips.map((tip) => <li key={tip}>{rich(tip)}</li>)}</ul>}
        </section>
      ))}
    </div>
  );
}
