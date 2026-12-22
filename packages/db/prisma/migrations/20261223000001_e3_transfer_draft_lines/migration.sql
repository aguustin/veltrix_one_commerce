-- Las líneas de una transferencia en borrador se reemplazan al editarla (todavía no tienen
-- movimientos). Una vez despachada, la aplicación ya no las borra.
GRANT DELETE ON stock_transfer_line TO commerce_app;
