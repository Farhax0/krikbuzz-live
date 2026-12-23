// Shared by the static guide pages. They are plain HTML and read fine without this.
import './fonts.js';
import './styles.css';
import { describeChase } from './runRate.js';

const form = document.querySelector('#calculator');
if (form) {
  const update = () => { document.querySelector('#result').textContent = describeChase(Object.fromEntries(new FormData(form))); };
  form.addEventListener('input', update);
  form.addEventListener('submit', (e) => { e.preventDefault(); update(); });
}
