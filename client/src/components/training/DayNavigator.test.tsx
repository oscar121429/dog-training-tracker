// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DayNavigator, formatLongDate } from './DayNavigator';

afterEach(cleanup);

// Miércoles 4 de noviembre de 2026, 12:00 en Madrid (UTC+1). Intervalo: 5 oct – 4 nov.
const NOW = new Date('2026-11-04T11:00:00Z');

const Harness = ({
  initial,
  now = NOW,
  onChange,
}: {
  initial: string;
  now?: Date;
  onChange?: (date: string) => void;
}) => {
  const [date, setDate] = useState(initial);
  return (
    <DayNavigator
      date={date}
      now={now}
      onChange={(next) => {
        onChange?.(next);
        setDate(next);
      }}
    />
  );
};

const previous = () => screen.getByRole('button', { name: /^Día anterior/ }) as HTMLButtonElement;
const next = () => screen.getByRole('button', { name: /^Día siguiente/ }) as HTMLButtonElement;
const todayButton = () => screen.getByRole('button', { name: 'Ir a hoy' }) as HTMLButtonElement;
const shown = () => document.querySelector('time')?.getAttribute('datetime');

describe('DayNavigator: fecha mostrada', () => {
  it('muestra la fecha larga en español, con el día de la semana', () => {
    render(<Harness initial="2026-11-04" />);
    expect(screen.getByText('Miércoles, 4 de noviembre de 2026')).toBeTruthy();
    expect(shown()).toBe('2026-11-04');
  });

  it('formatLongDate no desplaza el día por la zona horaria', () => {
    expect(formatLongDate('2026-01-01')).toBe('Jueves, 1 de enero de 2026');
    expect(formatLongDate('2026-12-31')).toBe('Jueves, 31 de diciembre de 2026');
    expect(formatLongDate('2028-02-29')).toBe('Martes, 29 de febrero de 2028');
  });

  it('indica con texto cuándo se está viendo hoy', () => {
    render(<Harness initial="2026-11-04" />);
    expect(screen.getByText('Es hoy')).toBeTruthy();
  });

  it('no lo indica en otros días', () => {
    render(<Harness initial="2026-11-03" />);
    expect(screen.queryByText('Es hoy')).toBeNull();
  });

  it('no tiene región aria-live propia (los anuncios los hace la pantalla)', () => {
    render(<Harness initial="2026-11-04" />);
    expect(document.querySelector('[aria-live]')).toBeNull();
  });

  it('es una navegación con nombre', () => {
    render(<Harness initial="2026-11-04" />);
    expect(screen.getByRole('navigation', { name: 'Navegación por días' })).toBeTruthy();
  });
});

describe('DayNavigator: anterior, siguiente y hoy', () => {
  it('el día anterior avisa con la fecha y se refleja', () => {
    const onChange = vi.fn();
    render(<Harness initial="2026-11-04" onChange={onChange} />);
    fireEvent.click(previous());
    expect(onChange).toHaveBeenCalledWith('2026-11-03');
    expect(shown()).toBe('2026-11-03');
  });

  it('el día siguiente avisa con la fecha', () => {
    const onChange = vi.fn();
    render(<Harness initial="2026-11-02" onChange={onChange} />);
    fireEvent.click(next());
    expect(onChange).toHaveBeenCalledWith('2026-11-03');
  });

  it('«Hoy» vuelve al día actual desde cualquier fecha del intervalo', () => {
    const onChange = vi.fn();
    render(<Harness initial="2026-10-20" onChange={onChange} />);
    fireEvent.click(todayButton());
    expect(onChange).toHaveBeenCalledWith('2026-11-04');
    expect(shown()).toBe('2026-11-04');
    expect(screen.getByText('Es hoy')).toBeTruthy();
  });

  it('«Hoy» está desactivado cuando ya se ve hoy y activado en otros días', () => {
    render(<Harness initial="2026-11-04" />);
    expect(todayButton().disabled).toBe(true);
    fireEvent.click(previous());
    expect(todayButton().disabled).toBe(false);
  });

  it('es controlado: sin cambiar la prop, la fecha no se mueve', () => {
    const onChange = vi.fn();
    render(<DayNavigator date="2026-11-04" now={NOW} onChange={onChange} />);
    fireEvent.click(previous());
    expect(onChange).toHaveBeenCalledWith('2026-11-03');
    expect(shown()).toBe('2026-11-04');
  });

  it('se puede recorrer varios días seguidos', () => {
    render(<Harness initial="2026-11-04" />);
    fireEvent.click(previous());
    fireEvent.click(previous());
    fireEvent.click(next());
    expect(shown()).toBe('2026-11-03');
  });

  it('los nombres accesibles incluyen el día de destino', () => {
    render(<Harness initial="2026-11-03" />);
    expect(previous().getAttribute('aria-label')).toBe('Día anterior: lunes, 2 de noviembre');
    expect(next().getAttribute('aria-label')).toBe('Día siguiente: miércoles, 4 de noviembre');
  });
});

describe('DayNavigator: límites', () => {
  it('no se puede avanzar más allá de hoy', () => {
    const onChange = vi.fn();
    render(<Harness initial="2026-11-04" onChange={onChange} />);
    expect(next().disabled).toBe(true);
    fireEvent.click(next());
    expect(onChange).not.toHaveBeenCalled();
    expect(previous().disabled).toBe(false);
  });

  it('el día anterior a hoy sí permite avanzar, pero solo hasta hoy', () => {
    render(<Harness initial="2026-11-03" />);
    expect(next().disabled).toBe(false);
    fireEvent.click(next());
    expect(shown()).toBe('2026-11-04');
    expect(next().disabled).toBe(true);
  });

  it('no se puede retroceder más allá de 30 días y se explica el motivo', () => {
    const onChange = vi.fn();
    render(<Harness initial="2026-10-05" onChange={onChange} />);
    expect(previous().disabled).toBe(true);
    fireEvent.click(previous());
    expect(onChange).not.toHaveBeenCalled();
    expect(screen.getByText(/Solo se puede registrar hasta 30 días atrás/)).toBeTruthy();
    expect(next().disabled).toBe(false);
  });

  it('un día antes del límite todavía permite retroceder, hasta el límite exacto', () => {
    render(<Harness initial="2026-10-06" />);
    expect(previous().disabled).toBe(false);
    expect(screen.queryByText(/Solo se puede registrar/)).toBeNull();
    fireEvent.click(previous());
    expect(shown()).toBe('2026-10-05');
    expect(previous().disabled).toBe(true);
  });

  it('el intervalo sigue el día de Madrid, no el de UTC', () => {
    // 23:30 UTC del 4 ya es el 5 de noviembre en Madrid.
    const late = new Date('2026-11-04T23:30:00Z');
    render(<Harness initial="2026-11-05" now={late} />);
    expect(screen.getByText('Es hoy')).toBeTruthy();
    expect(next().disabled).toBe(true);
    expect(todayButton().disabled).toBe(true);
    fireEvent.click(previous());
    expect(shown()).toBe('2026-11-04');
  });

  it('«Hoy» lleva al día de Madrid y no al del navegador', () => {
    const late = new Date('2026-11-04T23:30:00Z');
    const onChange = vi.fn();
    render(<Harness initial="2026-11-01" now={late} onChange={onChange} />);
    fireEvent.click(todayButton());
    expect(onChange).toHaveBeenCalledWith('2026-11-05');
  });

  it('una fecha futura fuera del intervalo vuelve a hoy con «Día anterior»', () => {
    const onChange = vi.fn();
    render(<Harness initial="2026-11-20" onChange={onChange} />);
    expect(next().disabled).toBe(true);
    fireEvent.click(previous());
    expect(onChange).toHaveBeenCalledWith('2026-11-04');
  });

  it('una fecha anterior al intervalo vuelve al límite con «Día siguiente»', () => {
    const onChange = vi.fn();
    render(<Harness initial="2026-09-01" onChange={onChange} />);
    expect(previous().disabled).toBe(true);
    fireEvent.click(next());
    expect(onChange).toHaveBeenCalledWith('2026-10-05');
  });
});

describe('DayNavigator: cambios de mes y año', () => {
  it('cruza el fin de mes en ambos sentidos', () => {
    const now = new Date('2026-11-04T11:00:00Z');
    render(<Harness initial="2026-11-01" now={now} />);
    fireEvent.click(previous());
    expect(shown()).toBe('2026-10-31');
    fireEvent.click(next());
    expect(shown()).toBe('2026-11-01');
  });

  it('cruza el fin de año en ambos sentidos', () => {
    const now = new Date('2027-01-10T11:00:00Z'); // intervalo: 11 dic – 10 ene
    render(<Harness initial="2027-01-01" now={now} />);
    fireEvent.click(previous());
    expect(shown()).toBe('2026-12-31');
    expect(screen.getByText('Jueves, 31 de diciembre de 2026')).toBeTruthy();
    fireEvent.click(next());
    expect(shown()).toBe('2027-01-01');
  });

  it('el intervalo cruza el cambio de año', () => {
    const now = new Date('2027-01-10T11:00:00Z');
    render(<Harness initial="2026-12-11" now={now} />);
    expect(previous().disabled).toBe(true);
    expect(next().disabled).toBe(false);
  });

  it('respeta el 29 de febrero de un año bisiesto', () => {
    const now = new Date('2028-03-05T11:00:00Z');
    render(<Harness initial="2028-03-01" now={now} />);
    fireEvent.click(previous());
    expect(shown()).toBe('2028-02-29');
    fireEvent.click(previous());
    expect(shown()).toBe('2028-02-28');
  });
});

describe('DayNavigator: cambios de horario de Madrid', () => {
  it('el 29 de marzo de 2026 (23 horas) se pasa de un día a otro sin saltarse ninguno', () => {
    const now = new Date('2026-03-31T10:00:00Z');
    render(<Harness initial="2026-03-30" now={now} />);
    fireEvent.click(previous());
    expect(shown()).toBe('2026-03-29');
    fireEvent.click(previous());
    expect(shown()).toBe('2026-03-28');
    fireEvent.click(next());
    fireEvent.click(next());
    expect(shown()).toBe('2026-03-30');
  });

  it('el 25 de octubre de 2026 (25 horas) se pasa de un día a otro sin repetir ninguno', () => {
    const now = new Date('2026-10-27T10:00:00Z');
    render(<Harness initial="2026-10-26" now={now} />);
    fireEvent.click(previous());
    expect(shown()).toBe('2026-10-25');
    fireEvent.click(previous());
    expect(shown()).toBe('2026-10-24');
    fireEvent.click(next());
    fireEvent.click(next());
    expect(shown()).toBe('2026-10-26');
  });

  it('«hoy» durante el cambio de hora sigue siendo el día de Madrid', () => {
    // 01:30 UTC del 29 de marzo: ya son las 03:30 de Madrid, mismo día.
    const now = new Date('2026-03-29T01:30:00Z');
    render(<Harness initial="2026-03-29" now={now} />);
    expect(screen.getByText('Es hoy')).toBeTruthy();
    expect(screen.getByText('Domingo, 29 de marzo de 2026')).toBeTruthy();
  });

  it('a medianoche de verano (22:00 UTC) ya es el día siguiente', () => {
    const now = new Date('2026-07-14T22:00:00Z');
    render(<Harness initial="2026-07-15" now={now} />);
    expect(screen.getByText('Es hoy')).toBeTruthy();
  });
});

describe('DayNavigator: fecha no válida', () => {
  it.each(['', 'hoy', '2026-02-30', '2026-13-01', '04-11-2026'])(
    'con %j muestra el aviso y no permite avanzar ni retroceder',
    (date) => {
      const onChange = vi.fn();
      render(<DayNavigator date={date} now={NOW} onChange={onChange} />);
      expect(screen.getByText('Fecha no válida')).toBeTruthy();
      expect(document.querySelector('time')).toBeNull();
      expect(previous().disabled).toBe(true);
      expect(next().disabled).toBe(true);
      expect(screen.queryByText('Es hoy')).toBeNull();
      fireEvent.click(previous());
      fireEvent.click(next());
      expect(onChange).not.toHaveBeenCalled();
    },
  );

  it('«Hoy» sigue activo y permite salir del estado inválido', () => {
    const onChange = vi.fn();
    render(<DayNavigator date="2026-02-30" now={NOW} onChange={onChange} />);
    expect(todayButton().disabled).toBe(false);
    fireEvent.click(todayButton());
    expect(onChange).toHaveBeenCalledWith('2026-11-04');
  });
});

describe('DayNavigator: bloqueo y accesibilidad', () => {
  it('con disabled bloquea los tres botones', () => {
    render(<DayNavigator date="2026-11-02" now={NOW} onChange={() => {}} disabled />);
    expect(previous().disabled).toBe(true);
    expect(next().disabled).toBe(true);
    expect(todayButton().disabled).toBe(true);
  });

  it('los tres controles son botones con nombre accesible y tipo button', () => {
    render(<Harness initial="2026-11-02" />);
    const buttons = screen.getAllByRole('button');
    expect(buttons).toHaveLength(3);
    for (const button of buttons) {
      expect(button.getAttribute('type')).toBe('button');
      expect(button.getAttribute('aria-label')).toBeTruthy();
    }
  });

  it('el nombre accesible contiene el texto visible (etiqueta en el nombre)', () => {
    render(<Harness initial="2026-11-02" />);
    expect(previous().getAttribute('aria-label')?.toLowerCase()).toContain('anterior');
    expect(next().getAttribute('aria-label')?.toLowerCase()).toContain('siguiente');
    expect(todayButton().getAttribute('aria-label')?.toLowerCase()).toContain('hoy');
  });

  it('las flechas decorativas se ocultan a los lectores de pantalla', () => {
    render(<Harness initial="2026-11-02" />);
    expect(document.querySelectorAll('button [aria-hidden="true"]')).toHaveLength(2);
  });

  it('los botones se activan con el teclado (Intro / Espacio los dispara el navegador como clic)', () => {
    render(<Harness initial="2026-11-02" />);
    previous().focus();
    expect(document.activeElement).toBe(previous());
    expect(previous().tabIndex).toBe(0);
  });
});
