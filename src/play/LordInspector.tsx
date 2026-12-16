import { LordAuraFit } from '../components/LordAura';
import { useLordFlip } from '../components/useLordFlip';
import { Dialog } from './Dialog';
import type { Lord } from './lords';
import { lordRules } from './rulesText';
import { Icon } from './Symbols';

interface LordInspectorProps {
  lord: Lord;
  onClose: () => void;
  /** In the Deck Builder: makes this Lord the deck's. */
  onChoose?: () => void;
}

/** A Nexus Lord's card up close, both sides, with its rules in words. */
export function LordInspector({ lord, onClose, onChoose }: LordInspectorProps) {
  const { card } = lord;
  const { ref, back, flip, canFlip } = useLordFlip(card.backImageUrl);
  const turn = back ? 'Show Front' : 'Show Ascended Side';
  return (
    <Dialog id="pl-dialog" className="pl-cardview" labelledBy="pl-dialogName" onClose={onClose}>
      <div id="pl-content">
        <div className="pl-cardbody">
          <button type="button" id="pl-flipCard" data-sfx="cardHover" onClick={flip} disabled={!canFlip} aria-label={`${turn} of ${lord.name}’s card`}>
            <div ref={ref} className="pl-turning">
              {/* The same living border the Lord wears in play (LordAura). */}
              <LordAuraFit affinity={lord.affinity}>
                <img src={back ? card.backImageUrl : card.imageUrl} alt={back ? `${lord.fullName}, Ascended` : lord.fullName} draggable={false} />
              </LordAuraFit>
            </div>
          </button>
          <div className="pl-bio">
            <p className="pl-eyebrow">{lord.affinity} · Nexus Lord</p>
            <h2 id="pl-dialogName">{lord.name}</h2>
            <p className="pl-subtitle">{lord.epithet}</p>
            <div aria-live="polite" className="pl-rules">
              {lordRules(back ? card.backRulesText : card.rulesText).map((r, i) => (
                <div key={i}>
                  <h3>{r.heading}</h3>
                  <p>{r.text}</p>
                </div>
              ))}
            </div>
            <div className="pl-bio-actions">
              {canFlip && (
                <button type="button" className="pl-outline" data-sfx="cardHover" onClick={flip}>
                  <Icon name="turn" />
                  {turn}
                </button>
              )}
              {onChoose && (
                <button type="button" className="pl-primary" onClick={onChoose}>
                  <Icon name="check" />
                  Choose Lord
                </button>
              )}
            </div>
          </div>
        </div>
      </div>
    </Dialog>
  );
}
