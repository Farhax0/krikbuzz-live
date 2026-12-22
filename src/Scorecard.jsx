export function Scorecard({ innings, loading }) {
  if (loading) return <p className="empty">Loading the scorecard…</p>;
  if (!innings.length) return <p className="empty">The scorecard fills in once play starts.</p>;
  return [...innings].reverse().map((inn) => (
    <article key={inn.innings} className="card">
      <h2>{inn.battingTeam} <span>{inn.runs}/{inn.wickets} ({inn.overs_text})</span></h2>
      <div className="scroll" tabIndex={0} role="region" aria-label={`${inn.battingTeam} batting`}>
        <table>
          <thead><tr><th scope="col">Batter</th><th scope="col">R</th><th scope="col">B</th><th scope="col">4s</th><th scope="col">6s</th><th scope="col">SR</th></tr></thead>
          <tbody>
            {inn.batters.map((p) => (
              <tr key={p.name}>
                <th scope="row">{p.name}{!inn.ended && p.name === inn.striker ? '*' : ''}<small>{p.out ?? 'not out'}</small></th>
                <td><b>{p.runs}</b></td><td>{p.balls}</td><td>{p.fours}</td><td>{p.sixes}</td><td>{p.strikeRate.toFixed(1)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="extras">Extras {inn.extras.total}: {inn.extras.wide} wd, {inn.extras.noball} nb, {inn.extras.bye} b, {inn.extras.legbye} lb</p>
      <div className="scroll" tabIndex={0} role="region" aria-label={`${inn.bowlingTeam} bowling`}>
        <table>
          <thead><tr><th scope="col">Bowler</th><th scope="col">O</th><th scope="col">R</th><th scope="col">W</th><th scope="col">Dots</th><th scope="col">Econ</th></tr></thead>
          <tbody>
            {inn.bowlers.map((p) => (
              <tr key={p.name}><th scope="row">{p.name}</th><td>{p.overs}</td><td>{p.runs}</td><td><b>{p.wickets}</b></td><td>{p.dots}</td><td>{p.economy.toFixed(2)}</td></tr>
            ))}
          </tbody>
        </table>
      </div>
      {inn.fallOfWickets.length > 0 && (
        <p className="extras">Fall of wickets: {inn.fallOfWickets.map((w) => `${w.runs}/${w.wicket} (${w.batter}, ${w.overs})`).join('; ')}</p>
      )}
    </article>
  ));
}
