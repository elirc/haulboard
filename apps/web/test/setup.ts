import '@testing-library/jest-dom';

// jsdom has no dialog methods and no layout, so it cannot scroll either.
HTMLDialogElement.prototype.showModal = function showModal() {
  this.setAttribute('open', '');
};
HTMLDialogElement.prototype.close = function close() {
  this.removeAttribute('open');
};
window.scrollTo = () => undefined;
