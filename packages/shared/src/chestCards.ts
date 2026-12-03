import type { GameCard } from './types';

// Classic 16-card US Monopoly Community Chest deck.
const chestCards: GameCard[] = [
  {
    id: 'cc-go',
    deck: 'chest',
    message: 'Advance to GO. Collect $200.',
    moveToTile: 0,
  },
  {
    id: 'cc-bank-error',
    deck: 'chest',
    message: 'Bank error in your favor. Collect $200.',
    reward: 200,
  },
  {
    id: 'cc-doctor',
    deck: 'chest',
    message: "Doctor's fee. Pay $50.",
    penalty: 50,
  },
  {
    id: 'cc-stock',
    deck: 'chest',
    message: 'From sale of stock you get $50.',
    reward: 50,
  },
  {
    id: 'cc-gooJF',
    deck: 'chest',
    message: 'Get Out of Jail Free. Keep this card until needed or traded.',
    getOutOfJailFree: true,
  },
  {
    id: 'cc-jail',
    deck: 'chest',
    message: 'Go directly to Jail. Do not pass GO, do not collect $200.',
    goToJail: true,
  },
  {
    id: 'cc-holiday',
    deck: 'chest',
    message: 'Holiday fund matures. Receive $100.',
    reward: 100,
  },
  {
    id: 'cc-tax-refund',
    deck: 'chest',
    message: 'Income tax refund. Collect $20.',
    reward: 20,
  },
  {
    id: 'cc-birthday',
    deck: 'chest',
    message: 'It is your birthday. Collect $10 from every player.',
    collectFromEachPlayer: 10,
  },
  {
    id: 'cc-life-insurance',
    deck: 'chest',
    message: 'Life insurance matures. Collect $100.',
    reward: 100,
  },
  {
    id: 'cc-hospital',
    deck: 'chest',
    message: 'Pay hospital fees of $100.',
    penalty: 100,
  },
  {
    id: 'cc-school',
    deck: 'chest',
    message: 'Pay school fees of $50.',
    penalty: 50,
  },
  {
    id: 'cc-consultancy',
    deck: 'chest',
    message: 'Receive $25 consultancy fee.',
    reward: 25,
  },
  {
    id: 'cc-street-repairs',
    deck: 'chest',
    message: 'You are assessed for street repairs: $40 per house and $115 per hotel.',
    repairsPerHouse: 40,
    repairsPerHotel: 115,
  },
  {
    id: 'cc-beauty',
    deck: 'chest',
    message: 'You have won second prize in a beauty contest. Collect $10.',
    reward: 10,
  },
  {
    id: 'cc-inherit',
    deck: 'chest',
    message: 'You inherit $100.',
    reward: 100,
  },
];

export default chestCards;
